import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {expect, it} from 'vitest'

function run() {
  const sites = [
    {repoId: 1, owner: 1, repo: 'mixS', installationId: 10, size: 100},
    {repoId: 2, owner: 1, repo: 'mixL', installationId: 10, size: 1000},
    {repoId: 3, owner: 2, repo: 'mixS', installationId: 20, size: 100},
  ]
  const sources = sites.map(s => ({repo_id: s.repoId, author_id: s.owner, failures: 0, lease_until: 0, pending: 0}))
  function event(action: string, repoId: number | null, startedAt: number, finishedAt: number, bodyFiles = 0) {
    const path = action + '/' + repoId + '/' + startedAt
    return {
      action,
      repoId,
      path,
      tracePath: path,
      startedAt,
      finishedAt,
      completed: [] as number[],
      calls: [] as {repoId: number; installationId: number; at: number; kind: string; status: number}[],
      checks: [] as {repoId: number; at: number; slot: number; status: number}[],
      sends: [] as {repoId: number; at: number; delaySeconds: number}[],
      reads: 3,
      writes: 2,
      bodyFiles,
      r2Puts: bodyFiles,
      r2Bytes: bodyFiles * 1000,
    }
  }
  function verify(row: ReturnType<typeof event>, repoId: number, at: number, slot: number, status = 200) {
    const {installationId} = sites[repoId - 1]
    row.checks.push({repoId, at, slot, status})
    const kinds = ['installation', 'repo']
    if (!slot && repoId !== 2) kinds.splice(1, 0, 'token')
    if (status === 200) kinds.push('pages')
    for (const kind of kinds) row.calls.push({repoId, installationId, at, kind, status: kind === 'repo' ? status : 200})
  }
  const connects = sites.map(({repoId}) => {
    const r = event('connect', repoId, 1000, 1100, 8)
    verify(r, repoId, 1000, 0)
    r.sends.push({repoId, at: 1090, delaySeconds: 0})
    return r
  })
  const queue = {batchSize: 2, tracePath: 'batch', attempts: 1, sentAt: 1100, backlogCount: 3, outcome: 'ack'}
  const limited = {...event('consumer', 1, 2000, 2500), ...queue}
  verify(limited, 1, 2150, 2000, 503)
  const success = {...event('consumer', 3, 2000, 3000, 92), ...queue, completed: [3]}
  verify(success, 3, 2150, 2000)
  const retry = {...queue, ...event('consumer', null, 2600, 2700), batchSize: 1, outcome: 'retry'}
  const sibling = {...queue, ...event('consumer', 2, 8000, 8300, 992), batchSize: 1, attempts: 2, completed: [2]}
  verify(sibling, 2, 8100, 8000)
  // The fixture receives this request 50 ms after Community begins verification.
  for (const c of sibling.calls) c.at += 50
  const probe = {...event('probeSync', 1, 3500, 3520), status: 429}
  const tick = {...event('tick', null, 80000, 80300, 92), completed: [1]}
  verify(tick, 1, 80120, 80000)
  const records = [...connects, limited, success, retry, sibling, probe, tick].reverse()
  const traces = Array.from(new Set(records.map(r => r.tracePath)), path => ({
    path,
    cpu_ms: path === 'batch' ? 10 : 2,
    wall_ms: 1000,
    outcome: 'ok',
  }))
  return {scenario: 'test', sites, sources, records, traces}
}

function summarize(data: ReturnType<typeof run>) {
  const script = fileURLToPath(new URL('../staging/summarize-mixed.mjs', import.meta.url))
  return spawnSync(process.execPath, [script, '-'], {input: JSON.stringify(data), encoding: 'utf8'})
}

it('distinguishes installation pacing from request spacing, including failed checks and scheduled recovery', () => {
  const result = summarize(run())
  expect(result.status, result.stderr).toBe(0)
  const summary = JSON.parse(result.stdout)
  expect(summary).toMatchObject({
    installations: 2,
    repositories: 3,
    posts: 1200,
    elapsedMs: 79300,
    invocations: 8,
    queueInvocations: 3,
    cpuMs: 24,
    queueCpuMs: 14,
    peakBatchConcurrency: 2,
    reads: 27,
    writes: 18,
    messages: 4,
    sends: 3,
    retries: 1,
    redeliveries: 1,
    noops: 1,
    simulatedCalls: 22,
    peakCallsPerMinute: 19,
    peakBackgroundCallsPerMinute: 8,
    peakInstallationCallsPerMinute: 12,
    peakInstallationAuthenticatedCallsPerMinute: 7,
    peakInstallationBackgroundAuthenticatedCallsPerMinute: 3,
    callsByStatus: {200: 21, 503: 1},
    callsByKind: {installation: 7, token: 2, repo: 7, pages: 6},
    peakCallsPerMinuteByKind: {installation: 6, token: 2, repo: 6, pages: 5},
    automatedChecks: 4,
    spacingPairs: 2,
    minSlotGapMs: 6000,
    slotGapsUnder6s: 0,
    minVerificationGapMs: 5950,
    verificationGapsUnder6s: 1,
    minLookupGapMs: 6000,
    lookupGapsUnder6s: 0,
  })
  expect(summary.byInstallation[1].minSlotGapMs).toBeNull()
  expect(summary.byRepo[0]).toMatchObject({firstWaitMs: 1060, syncMs: 79300, completedBy: 'tick'})
  expect(summary.bySize[0]).toMatchObject({size: 100, repositories: 2, syncMs: {min: 2000, p50: 40650, p95: 79300}})
})

it('excludes the exact rolling-minute boundary and counts a sub-six-second slot gap', () => {
  const data = run()
  const tick = data.records[0]
  tick.startedAt = 61000
  tick.checks[0].at = 61000
  tick.checks[0].slot = 61000
  for (const c of tick.calls) c.at = 61000
  data.records.find(r => r.action === 'consumer' && r.repoId === 2)!.checks[0].slot--
  const result = summarize(data)
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toMatchObject({
    peakCallsPerMinute: 19,
    peakBackgroundCallsPerMinute: 11,
    slotGapsUnder6s: 1,
    minSlotGapMs: 5999,
  })
})

it('rejects incomplete data, including a lost trace for a wakeup that did no work', () => {
  const data = run()
  data.sources[0].pending = 1
  expect(summarize(data).stderr).toContain('Unfinished source')
  data.sources[0].pending = 0
  data.records[0].bodyFiles--
  expect(summarize(data).stderr).toContain('Incomplete or repeated article copies')
  data.records[0].bodyFiles++
  data.records[0].completed.push(1)
  expect(summarize(data).stderr).toContain('duplicate completion')
  data.records[0].completed.pop()
  data.traces = data.traces.filter(t => t.path !== 'consumer/null/2600')
  expect(summarize(data).stderr).toContain('Missing or failed trace')
})

it('rejects a simulated lookup assigned to the wrong sibling and inconsistent batch lengths', () => {
  const data = run()
  const lookup = data.records[0].calls[0]
  lookup.repoId = 2
  expect(summarize(data).stderr).toContain('misattributed simulated lookup')
  lookup.repoId = 1
  for (const record of data.records) if ('batchSize' in record && record.tracePath === 'batch') record.batchSize = 1
  expect(summarize(data).stderr).toContain('Incomplete or duplicate trace join')
})
