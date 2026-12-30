import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {expect, it} from 'vitest'

function run() {
  const records = []
  const traces = []
  const publishers = 10
  for (let round = 1; round <= 5; round++) {
    // Exact one-minute separation checks the rolling window boundary.
    const startedAt = round * 60_000
    for (let owner = 1; owner <= publishers; owner++) {
      const path = round + '/' + owner
      const producer = {
        path,
        tracePath: path,
        owner,
        round,
        action: round === 1 ? 'connect' : 'sync',
        startedAt,
        finishedAt: startedAt + 30,
        bodyFiles: 8,
        gets: 3,
        tokens: Number(round === 1),
        githubTimes: Array(round === 1 ? 4 : 3).fill(startedAt + 1),
        queued: 1,
        writes: 10,
        cold: 0,
        r2Puts: 8,
      }
      records.push(producer)
      traces.push({path, cpu_ms: 2, wall_ms: 40, outcome: 'ok'})
      const pair = Math.floor((owner - 1) / 2)
      const tracePath = 'batch/' + round + '/' + pair
      const start = startedAt + 100 + 1000 * pair
      records.push({
        ...producer,
        path: 'consume/' + path,
        tracePath,
        action: 'consumer',
        sentAt: producer.finishedAt,
        startedAt: start,
        finishedAt: start + 1000,
        attempts: 1,
        backlogCount: null,
        batchSize: 2,
        bodyFiles: 92,
        githubTimes: [start, start, start],
        tokens: 0,
        queued: 0,
        writes: 20,
        r2Puts: 3,
      })
      if (owner % 2) traces.push({path: tracePath, cpu_ms: 8, wall_ms: 1000, outcome: 'ok'})
    }
  }
  return {publishers, records: records.reverse(), traces}
}

function summarize(data: ReturnType<typeof run>) {
  const script = fileURLToPath(new URL('../staging/summarize-sustained.mjs', import.meta.url))
  return spawnSync(process.execPath, [script, '-'], {encoding: 'utf8', input: JSON.stringify(data)})
}

it('counts shared CPU once, merges simultaneous queue events and measures fairness before drain', () => {
  const result = summarize(run())
  expect(result.status, result.stderr).toBe(0)
  const summary = JSON.parse(result.stdout)
  expect(summary).toMatchObject({
    posts: 5000,
    elapsedMs: 245100,
    cpuMs: 300,
    queueCpuMs: 200,
    httpCpuMs: 100,
    peakCpuMs: 8,
    writes: 1500,
    peakWaiting: 10,
    peakInFlight: 2,
    peakOutstanding: 10,
    peakReportedBacklog: null,
    waitMs: {min: 70, p50: 2070, p95: 4070, max: 4070},
    syncMs: {min: 1100, p50: 3100, p95: 5100, max: 5100},
    simulatedCalls: 310,
    peakCallsPerMinute: 70,
    peakCallsAfterFirstMinute: 60,
    peakConsumerCallsPerMinute: 30,
    startSpreadMs: 0,
    producerMs: {min: 30, p50: 30, p95: 30, max: 30},
    consumerMs: {min: 1000, p50: 1000, p95: 1000, max: 1000},
    peakOwnerCallsPerMinute: 7,
    halfMin: 2,
    halfMax: 3,
    maxRoundGap: 1,
  })
  // At completion #25 its sibling also completes, so six owners have
  // finished three releases and the remaining four have finished two.
  expect(summary.halfJain).toBeCloseTo(26 ** 2 / 700)
  expect(summary.backlog.at(-1).outstanding).toBe(0)
})

it('rejects missing CPU, incomplete batch joins and missing simulated request times', () => {
  const data = run()
  const record = data.records[0]
  const previous = record.tracePath
  record.tracePath = 'missing'
  expect(summarize(data).stderr).toContain('Missing or failed trace')
  record.tracePath = previous
  record.githubTimes.pop()
  expect(summarize(data).stderr).toContain('Missing GitHub timestamps')
  data.records.shift()
  expect(summarize(data).stderr).toContain('Incomplete or duplicate trace join')
})
