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
    peakBatchConcurrency: 1,
    reads: null,
    claimDelayMs: null,
    waitMs: {min: 70, p50: 2070, p95: 4070, max: 4070},
    syncMs: {min: 1100, p50: 3100, p95: 5100, max: 5100},
    releasesThroughLastFirst: 10,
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
    p95RoundGap: 1,
    maxRoundGap: 1,
  })
  expect(summary.transportWaitMs).toEqual(summary.waitMs)
  // At completion #25 its sibling also completes, so six owners have
  // finished three releases and the remaining four have finished two.
  expect(summary.halfJain).toBeCloseTo(26 ** 2 / 700)
  expect(summary.backlog.at(-1).outstanding).toBe(0)
})

function matchedRun() {
  const input = run()
  const records = input.records.map(event => {
    if (event.action !== 'consumer' || !('sentAt' in event)) {
      const enqueuedAt = event.startedAt + (event.owner === 1 ? 110 : 20)
      return {...event, reads: 3, enqueuedAt, finishedAt: enqueuedAt + 10}
    }
    // Two overlapping batches of two jobs. Owner 1's work becomes
    // eligible during an invocation triggered by another publisher.
    const startedAt = event.round * 60_000 + 100 + Math.floor((event.owner - 1) / 4) * 1000
    return {
      ...event,
      reads: 7,
      startedAt,
      claimedAt: startedAt + 40,
      finishedAt: startedAt + 1000,
      githubTimes: [startedAt + 40, startedAt + 40, startedAt + 40],
    }
  })
  return {...input, scheduler: 'oldest', concurrency: 4, records}
}

it('separates the claimed publisher’s wait from transport and counts overlapping batches once', () => {
  const result = summarize(matchedRun())
  expect(result.status, result.stderr).toBe(0)
  const summary = JSON.parse(result.stdout)
  expect(summary).toMatchObject({
    scheduler: 'oldest',
    concurrency: 4,
    peakBatchConcurrency: 2,
    peakInFlight: 4,
    reads: 500,
    httpReads: 150,
    queueReads: 350,
    peakWaiting: 10,
    peakLogicalWaiting: 9,
    peakLogicalOutstanding: 10,
    claimSamples: 50,
    prestartedClaims: 5,
    waitMs: {min: 0, p50: 1080, p95: 2080, max: 2080},
    transportWaitMs: {min: 70, p50: 1070, p95: 2070, max: 2070},
    claimDelayMs: {min: 40, p50: 40, p95: 40, max: 40},
    readyToClaimMs: {min: 30, p50: 1120, p95: 2120, max: 2120},
  })
  expect(summary.byRound[0]).toMatchObject({owner: 1, round: 1, waitMs: 0, transportWaitMs: 70, readyToClaimMs: 30})
  expect(summary.meanWaiting * summary.elapsedMs).toBeCloseTo(43500)
  expect(summary.meanLogicalWaiting * summary.elapsedMs).toBeCloseTo(43600)
  expect(summary.meanBatchConcurrency * summary.elapsedMs).toBeCloseTo(25000)
  expect(summary.firstWaitMs).toEqual(summary.waitMs)
})

it('keeps a direct batch active until its last sibling finishes and counts one brief two-round gap', () => {
  const data = run()
  const records = data.records.map(event => {
    // Owner 10 finishes its first round after owners 1 and 2 finish their
    // second at 121100, but before the next pair finishes at 122100.
    const delayed = event.owner === 10
    if ('sentAt' in event) {
      return {
        ...event,
        reads: 4,
        claimedAt: event.startedAt + 10,
        sentAt: delayed && event.round === 2 ? 122040 : event.sentAt,
        finishedAt: delayed && event.round === 1 ? 122000 : event.finishedAt,
      }
    }
    const startedAt = delayed && event.round === 2 ? 122010 : event.startedAt
    return {
      ...event,
      reads: 2,
      startedAt,
      githubTimes: event.githubTimes.map(() => startedAt + 1),
      enqueuedAt: startedAt + 20,
      finishedAt: startedAt + 30,
    }
  })
  const input = {...data, records, scheduler: 'direct', concurrency: 2}
  const result = summarize(input)
  expect(result.status, result.stderr).toBe(0)
  const summary = JSON.parse(result.stdout)
  expect(summary).toMatchObject({
    scheduler: 'direct',
    concurrency: 2,
    peakBatchConcurrency: 2,
    peakInFlight: 3,
    p95RoundGap: 1,
    maxRoundGap: 2,
    releasesThroughLastFirst: 12,
    prestartedClaims: 0,
    waitMs: {min: 80},
    transportWaitMs: {min: 70},
    readyToClaimMs: {min: 90},
  })
})

it('rejects an unclaimed wake-up or redelivery instead of dropping it from queue CPU', () => {
  const data = matchedRun()
  data.traces.push({path: '/__sustain/consumer/0123456789abcdef', cpu_ms: 1, wall_ms: 10, outcome: 'ok'})
  expect(summarize(data).stderr).toContain('Unmatched staging trace')
  data.traces.pop()
  const records = data.records.map(r => ('attempts' in r ? {...r, attempts: 2} : r))
  expect(summarize({...data, records}).stderr).toContain('Unexpected queue redelivery')
})

it('rejects matched workloads with missing producer or claim timestamps or importer reads', () => {
  const data = matchedRun()
  expect(summarize({...data, records: data.records.map(r => ({...r, reads: undefined}))}).stderr).toContain(
    'Missing D1 reads',
  )
  expect(summarize({...data, records: data.records.map(r => ({...r, enqueuedAt: undefined}))}).stderr).toContain(
    'producer enqueue time',
  )
  expect(summarize({...data, records: data.records.map(r => ({...r, claimedAt: undefined}))}).stderr).toContain(
    'Invalid claim time',
  )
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
