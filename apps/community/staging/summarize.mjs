// Join the Cloudflare tail rows to completed client requests. Missing CPU
// measurements must never be filled with client times or zeroes.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const [traces, ...files] = process.argv.slice(2)
assert(traces && files.length, 'Expected a tail JSON file and one NDJSON file per trial')
const input = JSON.parse(readFileSync(traces, 'utf8'))
const rows = input[0]?.results ?? input
const index = new Map(rows.map(row => [row.path, row]))
assert.equal(index.size, rows.length, 'Duplicate trace path')
const seen = new Set()
const counters = ['r2Puts', 'r2Gets', 'r2Bytes', 'r2Lists', 'r2Deletes', 'sourceBytes', 'mediaBytes', 'mediaCount']
const packCounters = [...counters, 'r2PackPuts', 'bodyFiles']
const summary = []
for (const [i, filename] of files.entries()) {
  const groups = new Map()
  for (const line of readFileSync(filename, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line)
    assert(!r.error, 'Failed request ' + r.path)
    assert(!seen.has(r.path), 'Duplicate request ' + r.path)
    seen.add(r.path)
    if (r.action === 'warm') continue
    const t = index.get(r.path)
    assert(
      t &&
        t.outcome === 'ok' &&
        Number.isFinite(t.cpu_ms) &&
        t.cpu_ms >= 0 &&
        Number.isFinite(t.wall_ms) &&
        t.wall_ms >= 0,
      'Missing or failed trace ' + r.path,
    )
    const phase = ['connect', 'tick'].includes(r.action) ? 'initial' : r.action
    const media = phase === 'media' || phase === 'cached'
    assert(media || ['initial', 'poll', 'edit'].includes(phase), 'Unexpected action ' + r.action)
    // The original R2 benchmark emitted one object per article and lacked
    // pack counters. Its logs must still pass the original strict PUT check.
    const hasPacks = r.r2 === true && ('r2PackPuts' in r || 'bodyFiles' in r)
    const extra = r.r2 === true ? (hasPacks ? packCounters : counters) : []
    for (const field of ['writes', 'bodyWrites', 'gets', 'tokens', 'files', 'cold', ...extra]) {
      assert(Number.isSafeInteger(r[field]) && r[field] >= 0, 'Invalid ' + field + ' for ' + r.path)
    }
    if (r.action === 'tick') assert([1, 2].includes(r.verification))
    else assert.equal(r.verification, media ? 0 : 2)
    assert.equal(r.gets, 3 * r.verification)
    assert(r.tokens <= r.verification, 'Unexpected installation token requests ' + r.path)
    if (media) {
      assert.equal(r.r2, true)
      assert.equal(r.mediaCount, 6)
      assert.equal(r.mediaBytes, 713624)
      assert.equal(r.files, phase === 'media' ? 6 : 0)
      assert.equal(r.r2Puts, r.files)
      assert.equal(r.r2Gets, phase === 'media' ? 12 : 6)
    }
    const key = r.size + '/' + phase
    const group = groups.get(key) ?? {
      trial: i + 1,
      posts: r.size,
      phase,
      invocations: 0,
      cpuMs: 0,
      wallMs: 0,
      peakCpuMs: 0,
      indexWrites: 0,
      bodyWrites: 0,
      gets: 0,
      tokens: 0,
      pages: 0,
      cold: 0,
      ...Object.fromEntries(extra.map(field => [field, 0])),
    }
    assert.equal('r2Puts' in group, extra.length > 0, 'Mixed counter formats ' + key)
    assert.equal('r2PackPuts' in group, hasPacks, 'Mixed pack counter formats ' + key)
    for (const field of extra) group[field] += r[field]
    if (phase === 'initial')
      assert.equal(r.action, group.invocations ? 'tick' : 'connect', 'Incomplete or repeated initial phase')
    else assert.equal(group.invocations, 0, 'Repeated ' + phase)
    group.invocations++
    group.cpuMs += t.cpu_ms
    group.wallMs += t.wall_ms
    group.peakCpuMs = Math.max(group.peakCpuMs, t.cpu_ms)
    group.indexWrites += r.writes
    group.bodyWrites += r.bodyWrites
    group.gets += r.gets
    group.tokens += r.tokens
    group.pages += r.files
    group.cold += r.cold
    assert.equal(r.results.length, 2)
    const target = r.size + Number(phase === 'edit' || media)
    for (const row of r.results) {
      assert.equal(row.failures, 0)
      assert.equal(row.indexed, target)
      assert(Number.isSafeInteger(row.ready) && row.ready >= 0 && row.ready <= target)
      if (phase !== 'initial') assert.equal(row.ready, target)
    }
    if (hasPacks) {
      assert(r.bodyFiles <= r.files && r.r2PackPuts <= r.r2Puts)
      if (phase === 'initial') {
        // Count successful logical copies independently from physical writes.
        assert.equal(
          group.bodyFiles,
          r.results.reduce((sum, row) => sum + row.ready, 0),
        )
        const singles = r.r2Puts - r.r2PackPuts
        const packed = r.bodyFiles - singles
        assert(packed >= 2 * r.r2PackPuts && packed <= 32 * r.r2PackPuts, 'Expected 2–32 bodies per pack')
      } else {
        assert.equal(r.r2PackPuts, 0)
        assert.equal(r.bodyFiles, phase === 'edit' ? 4 : 0)
      }
    }
    group.complete = r.results.every(row => row.ready === target)
    groups.set(key, group)
  }
  assert(groups.size, 'No measured requests in ' + filename)
  for (const group of groups.values()) {
    assert(group.complete, 'Incomplete trial')
    if ('r2Puts' in group) {
      if (group.phase === 'initial') assert.equal(group.bodyFiles ?? group.r2Puts, group.posts * 2)
      if (group.phase === 'edit') assert.equal(group.r2Puts, 4)
      if (group.phase === 'poll') assert.equal(group.r2Puts, 0)
    }
    summary.push(group)
  }
}
for (const group of summary) console.log(JSON.stringify(group))
