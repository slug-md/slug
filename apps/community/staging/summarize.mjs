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
const invocations = new Map()
const counters = ['r2Puts', 'r2Gets', 'r2Bytes', 'r2Lists', 'r2Deletes', 'sourceBytes', 'mediaBytes', 'mediaCount']
const packCounters = [...counters, 'r2PackPuts', 'bodyFiles']

function summarizeQueue(group, events) {
  const [connect, ...deliveries] = events
  assert.equal(connect.queued, 2)
  assert.equal(connect.bodyFiles, 16)
  const queued = events.reduce((sum, event) => sum + event.queued, 0)
  assert.equal(deliveries.length, queued, 'Expected one delivery per queued message')
  for (const record of deliveries) {
    assert.equal(record.attempts, 1, 'Unexpected queue redelivery')
    assert(Number.isSafeInteger(record.sentAt))
    assert([0, 1].includes(record.queued))
    assert(record.bodyFiles > 0)
  }
  // Concurrent consumers may commit and record progress in different orders.
  // Check each source independently, including its own terminal delivery.
  for (const writer of [1, 2]) {
    const repoId = group.posts * 10 + writer
    const source = deliveries.filter(event => event.repoId === repoId)
    assert.equal(
      source.reduce((sum, event) => sum + event.bodyFiles, 0),
      group.posts - 8,
    )
    assert.equal(source.filter(event => !event.queued).length, 1)
    assert(source.some(event => event.results.some(row => row.repo_id === repoId && row.ready === group.posts)))
  }

  // Tail wall time counts overlapping invocations in full. Merge importer
  // intervals to count concurrent work once and exclude idle queue gaps.
  let activeMs = 0
  let end = 0
  let first = 0
  let calls = 0
  let peakCallsPerMinute = 0
  events.sort((a, b) => a.startedAt - b.startedAt)
  for (const {startedAt, finishedAt, gets, tokens} of events) {
    assert(Number.isSafeInteger(startedAt) && Number.isSafeInteger(finishedAt) && startedAt <= finishedAt)
    activeMs += Math.max(0, finishedAt - Math.max(end, startedAt))
    end = Math.max(end, finishedAt)
    // Approximate each verification's calls at invocation start.
    calls += gets + tokens
    while (startedAt - events[first].startedAt >= 60_000) {
      calls -= events[first].gets + events[first].tokens
      first++
    }
    peakCallsPerMinute = Math.max(peakCallsPerMinute, calls)
  }
  return {
    queued,
    consumers: deliveries.length,
    pairedBatches: deliveries.filter(event => event.batchSize === 2).length / 2,
    maxAttempts: Math.max(...deliveries.map(event => event.attempts)),
    elapsedMs: Math.max(...deliveries.map(event => event.finishedAt)) - connect.startedAt,
    activeMs,
    peakCallsPerMinute,
    complete: true,
  }
}

const summary = []
for (const [i, filename] of files.entries()) {
  const groups = new Map()
  const queueRuns = new Map()
  for (const line of readFileSync(filename, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line)
    assert(!r.error, 'Failed request ' + r.path)
    assert(!seen.has(r.path), 'Duplicate request ' + r.path)
    seen.add(r.path)
    if (r.action === 'warm') continue
    // Each queue message has its own importer counters. A batch shares one
    // Worker trace, even when the two messages start and finish separately.
    if ('tracePath' in r || 'batchSize' in r) {
      assert.equal(r.action, 'consumer')
      assert(typeof r.tracePath === 'string' && r.tracePath.length > 0)
      assert([1, 2].includes(r.batchSize))
    }
    const tracePath = r.tracePath ?? r.path
    const batchSize = r.batchSize ?? 1
    const t = index.get(tracePath)
    assert(
      t &&
        t.outcome === 'ok' &&
        Number.isFinite(t.cpu_ms) &&
        t.cpu_ms >= 0 &&
        Number.isFinite(t.wall_ms) &&
        t.wall_ms >= 0,
      'Missing or failed trace ' + tracePath,
    )
    const phase = ['connect', 'tick', 'consumer'].includes(r.action) ? 'initial' : r.action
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
    else if (r.action === 'consumer') assert.equal(r.verification, 1)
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
    if (r.action === 'connect' && r.queued > 0) queueRuns.set(group, [])
    const queueRun = queueRuns.get(group)
    if (phase === 'initial') {
      const continuation = queueRun ? 'consumer' : 'tick'
      assert.equal(r.action, group.invocations ? continuation : 'connect', 'Incomplete or repeated initial phase')
      queueRun?.push(r)
    } else assert.equal(group.invocations, 0, 'Repeated ' + phase)
    const batch = invocations.get(tracePath)
    if (batch) {
      assert(batch.group === group && batch.batchSize === batchSize, 'Mismatched batch ' + tracePath)
      batch.count++
      assert(batch.count <= batchSize, 'Extra record for trace ' + tracePath)
    } else {
      invocations.set(tracePath, {group, batchSize, count: 1})
      group.invocations++
      group.cpuMs += t.cpu_ms
      group.wallMs += t.wall_ms
      group.peakCpuMs = Math.max(group.peakCpuMs, t.cpu_ms)
    }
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
        if (!queueRun)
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
    if (queueRuns.has(group)) Object.assign(group, summarizeQueue(group, queueRuns.get(group)))
    assert(group.complete, 'Incomplete trial')
    if ('r2Puts' in group) {
      if (group.phase === 'initial') assert.equal(group.bodyFiles ?? group.r2Puts, group.posts * 2)
      if (group.phase === 'edit') assert.equal(group.r2Puts, 4)
      if (group.phase === 'poll') assert.equal(group.r2Puts, 0)
    }
    summary.push(group)
  }
}
for (const [path, batch] of invocations) assert.equal(batch.count, batch.batchSize, 'Incomplete batch ' + path)
for (const group of summary) console.log(JSON.stringify(group))
