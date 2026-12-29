// Join the Cloudflare tail rows to completed client requests. Missing CPU
// measurements must never be filled with client times or zeroes.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const [traces, ...files] = process.argv.slice(2)
assert(traces && files.length, 'Expected a tail JSON file and one NDJSON file per trial')
const input = JSON.parse(readFileSync(traces, 'utf8'))
const rows = input[0]?.results ?? input
const index = new Map(rows.map(row => [row.path, row]))
const seen = new Set()
for (const [i, filename] of files.entries()) {
  const groups = new Map()
  for (const line of readFileSync(filename, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line)
    if (r.action === 'warm') continue
    const t = index.get(r.path)
    assert(
      t && t.outcome === 'ok' && Number.isFinite(t.cpu_ms) && Number.isFinite(t.wall_ms),
      'Missing or failed trace ' + r.path,
    )
    assert(!seen.has(r.path), 'Duplicate request ' + r.path)
    seen.add(r.path)
    const phase = ['connect', 'tick'].includes(r.action) ? 'initial' : r.action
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
    }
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
    assert.equal(r.verification, 2)
    assert.equal(r.results.length, 2)
    const target = r.size + Number(phase === 'edit')
    for (const row of r.results) {
      assert.equal(row.failures, 0)
      assert.equal(row.indexed, target)
    }
    group.complete = r.results.every(row => row.ready === target)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    assert(group.complete, 'Incomplete trial')
    console.log(JSON.stringify(group))
  }
}
