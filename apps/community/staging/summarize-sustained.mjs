// One run contains five successive 100-post releases from each publisher.
// Use the Worker event times, independent of driver polling and tail delivery.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const filename = process.argv[2]
assert(filename, 'Expected a sustained staging run JSON file')
const {publishers, scheduler, concurrency, records, traces} = JSON.parse(
  readFileSync(filename === '-' ? 0 : filename, 'utf8'),
)
assert([10, 25, 50].includes(publishers))
const matched = scheduler !== undefined || concurrency !== undefined
if (matched) {
  assert(['direct', 'oldest'].includes(scheduler), 'Unknown scheduler')
  assert([1, 2, 4].includes(concurrency), 'Invalid consumer concurrency')
}
const hasReads = matched || records.some(r => r.reads != null)
const reads = rows => (hasReads ? sum(rows, 'reads') : null)
const ascending = (a, b) => a - b
const sum = (rows, field) => rows.reduce((total, r) => total + r[field], 0)
const max = (rows, field) => Math.max(...rows.map(r => r[field]))
function distribution(rows, field) {
  const sorted = rows.map(r => r[field]).sort(ascending)
  const n = sorted.length
  const p50 = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
  return {min: sorted[0], p50, p95: sorted[Math.ceil(n * 0.95) - 1], max: sorted.at(-1)}
}

// Count individual simulated GETs and token POSTs in (t - 60 s, t].
function github(rows, from = 0) {
  const times = rows
    .flatMap(r => r.githubTimes)
    .filter(time => time >= from)
    .sort(ascending)
  let first = 0
  let peakCallsPerMinute = 0
  let peakCallsAt
  for (const [i, t] of times.entries()) {
    while (t - times[first] >= 60_000) first++
    if (i + 1 - first > peakCallsPerMinute) {
      peakCallsPerMinute = i + 1 - first
      peakCallsAt = t
    }
  }
  return {simulatedCalls: times.length, peakCallsPerMinute, peakCallsAt}
}

// A queue batch has one CPU measurement and separate importer counters per
// message. Reject incomplete joins, retries and partial imports explicitly.
const tail = new Map(traces.map(t => [t.path, t]))
assert.equal(tail.size, traces.length, 'Duplicate trace path')
const batches = new Map()
const paths = new Set()
for (const r of records) {
  assert(typeof r.path === 'string' && !paths.has(r.path), 'Missing or duplicate record path')
  paths.add(r.path)
  assert(!r.error && ['connect', 'sync', 'consumer'].includes(r.action))
  assert(Number.isInteger(r.owner) && r.owner >= 1 && r.owner <= publishers)
  assert(Number.isInteger(r.round) && r.round >= 1 && r.round <= 5)
  for (const key of ['startedAt', 'finishedAt', 'bodyFiles', 'writes', 'cold', 'r2Puts'])
    assert(Number.isSafeInteger(r[key]) && r[key] >= 0, 'Invalid ' + key + ' for ' + r.path)
  if (hasReads) assert(Number.isSafeInteger(r.reads) && r.reads >= 0, 'Missing D1 reads for ' + r.path)
  assert(r.finishedAt >= r.startedAt && r.bodyFiles > 0 && [0, 1].includes(r.queued))
  assert.equal(r.gets, 3)
  assert([0, 1].includes(r.tokens))
  assert.equal(r.githubTimes.length, r.gets + r.tokens, 'Missing GitHub timestamps')
  assert(r.githubTimes.every(Number.isSafeInteger))
  assert(r.sendBacklog == null || (Number.isSafeInteger(r.sendBacklog) && r.sendBacklog >= 0))
  if (r.action === 'consumer') {
    assert.equal(r.attempts, 1, 'Unexpected queue redelivery')
    assert([1, 2].includes(r.batchSize))
    assert(Number.isSafeInteger(r.sentAt) && r.sentAt <= r.startedAt, 'Invalid enqueue time')
    assert(r.backlogCount == null || (Number.isSafeInteger(r.backlogCount) && r.backlogCount >= 0))
    if (matched || r.claimedAt != null)
      assert(
        Number.isSafeInteger(r.claimedAt) && r.startedAt <= r.claimedAt && r.claimedAt <= r.finishedAt,
        'Invalid claim time',
      )
  } else if (matched || r.enqueuedAt != null) {
    assert(
      Number.isSafeInteger(r.enqueuedAt) && r.startedAt <= r.enqueuedAt && r.enqueuedAt <= r.finishedAt,
      'Missing or invalid producer enqueue time',
    )
  }
  const batch = batches.get(r.tracePath) ?? []
  batch.push(r)
  batches.set(r.tracePath, batch)
}
for (const path of tail.keys())
  if (path.startsWith('/__sustain/')) assert(batches.has(path), 'Unmatched staging trace ' + path)
const invocationsByTrace = Array.from(batches, ([path, batch]) => {
  const t = tail.get(path)
  assert(t && t.outcome === 'ok', 'Missing or failed trace ' + path)
  assert(Number.isFinite(t.cpu_ms) && t.cpu_ms >= 0 && Number.isFinite(t.wall_ms) && t.wall_ms >= 0)
  const {action} = batch[0]
  for (const r of batch) {
    assert.equal(r.action, action)
    assert.equal(batch.length, action === 'consumer' ? r.batchSize : 1, 'Incomplete or duplicate trace join')
  }
  return {
    path,
    action,
    startedAt: Math.min(...batch.map(r => r.startedAt)),
    finishedAt: max(batch, 'finishedAt'),
    batchSize: batch.length,
    cpuMs: t.cpu_ms,
    wallMs: t.wall_ms,
    backlogCount: batch[0].backlogCount ?? null,
  }
})
const queue = invocationsByTrace.filter(t => t.action === 'consumer')
const http = invocationsByTrace.filter(t => t.action !== 'consumer')
const jobs = records.filter(r => r.action === 'consumer')
const producers = records.filter(r => r.action !== 'consumer')
const startedAt = Math.min(...producers.map(r => r.startedAt))
const byRound = []
const byOwner = []
for (let owner = 1; owner <= publishers; owner++) {
  const source = records.filter(r => r.owner === owner)
  const releases = []
  for (let round = 1; round <= 5; round++) {
    const rows = source.filter(r => r.round === round)
    const requests = rows.filter(r => r.action !== 'consumer')
    const deliveries = rows.filter(r => r.action === 'consumer')
    assert.equal(requests.length, 1, 'Expected one producer per release')
    const [request] = requests
    assert.equal(request.action, round === 1 ? 'connect' : 'sync')
    assert.equal(request.bodyFiles, 8)
    assert.equal(request.queued, 1)
    assert.equal(deliveries.length, 1, 'Expected one continuation per 100-post release')
    const [job] = deliveries
    assert.equal(job.queued, 0)
    assert.equal(sum(rows, 'bodyFiles'), 100, 'Incomplete or repeated article copies')
    const {finishedAt, claimedAt} = job
    // A generic wake-up can select a different publisher from the one
    // that sent it. A batch already running when this publisher commits
    // can claim it before the producer's send returns. Count no wait then.
    // Older direct runs only captured the message timestamp.
    const enqueuedAt = request.enqueuedAt ?? job.sentAt
    assert(finishedAt >= enqueuedAt, 'Completion before this release')
    assert((claimedAt ?? job.startedAt) >= request.startedAt, 'Delivery before this release')
    assert(request.startedAt >= (releases.at(-1)?.finishedAt ?? startedAt), 'Overlapping releases for one publisher')
    releases.push({
      owner,
      round,
      startedAt: request.startedAt,
      enqueuedAt,
      consumerStartedAt: job.startedAt,
      finishedAt,
      syncMs: finishedAt - request.startedAt,
      producerMs: request.finishedAt - request.startedAt,
      consumerMs: finishedAt - job.startedAt,
      messages: deliveries.length,
      waitMs: Math.max(0, job.startedAt - enqueuedAt),
      transportWaitMs: job.startedAt - job.sentAt,
      claimedAt: claimedAt ?? null,
      claimDelayMs: claimedAt == null ? null : claimedAt - job.startedAt,
      readyToClaimMs: claimedAt == null ? null : Math.max(0, claimedAt - enqueuedAt),
      reads: reads(rows),
      writes: sum(rows, 'writes'),
      simulatedCalls: sum(rows, 'gets') + sum(rows, 'tokens'),
    })
  }
  byRound.push(...releases)
  byOwner.push({
    owner,
    startedAt: releases[0].startedAt,
    finishedAt: releases.at(-1).finishedAt,
    elapsedMs: releases.at(-1).finishedAt - releases[0].startedAt,
    firstSyncMs: releases[0].syncMs,
    waitMs: sum(releases, 'waitMs'),
    worstSyncMs: max(releases, 'syncMs'),
    reads: reads(source),
    writes: sum(source, 'writes'),
    ...github(source),
  })
}
const finishedAt = max(byOwner, 'finishedAt')
const elapsedMs = finishedAt - startedAt
assert(elapsedMs > 0)

// Merge simultaneous events before measuring peaks. Intervals are half-open
// so finishing one batch as the next starts never adds a phantom consumer.
// Transport entries track wake-ups, logical entries track actual publishers.
const times = new Set([startedAt, finishedAt])
for (const release of byRound) times.add(release.enqueuedAt)
for (const job of jobs) {
  times.add(job.sentAt)
  times.add(job.startedAt)
  times.add(job.finishedAt)
}
const backlog = Array.from(times)
  .sort(ascending)
  .map(at => {
    const pending = jobs.filter(r => r.sentAt <= at && r.finishedAt > at)
    const waiting = pending.filter(r => r.startedAt > at).length
    const logical = byRound.filter(r => r.enqueuedAt <= at && r.finishedAt > at)
    const logicalWaiting = logical.filter(r => r.consumerStartedAt > at).length
    const activeBatches = queue.filter(r => r.startedAt <= at && r.finishedAt > at).length
    return {
      at,
      waiting,
      inFlight: pending.length - waiting,
      outstanding: pending.length,
      logicalWaiting,
      logicalOutstanding: logical.length,
      activeBatches,
    }
  })
assert.equal(backlog[0].at, startedAt)
assert.equal(backlog.at(-1).outstanding, 0)
const claims = byRound.filter(r => r.claimedAt !== null)
const reported = queue.filter(t => t.backlogCount !== null)
const sends = records.filter(r => r.sendBacklog != null)

// Measure progress when half the releases have completed, including all ties.
// At the end, every publisher has five releases and Jain's index is always 1.
const milestones = byRound.map(r => r.finishedAt).sort(ascending)
const halfAt = milestones[Math.ceil(milestones.length / 2) - 1]
for (const row of byOwner) row.halfRounds = byRound.filter(r => r.owner === row.owner && r.finishedAt <= halfAt).length
const progress = byOwner.map(r => r.halfRounds)
const halfJain = sum(byOwner, 'halfRounds') ** 2 / (publishers * progress.reduce((s, n) => s + n ** 2, 0))
// Sample the gap once per distinct completion time, including all ties.
const gaps = []
for (const at of new Set(milestones)) {
  const counts = Array(publishers).fill(0)
  for (const r of byRound) if (r.finishedAt <= at) counts[r.owner - 1]++
  gaps.push({gap: Math.max(...counts) - Math.min(...counts)})
}
const roundGap = distribution(gaps, 'gap')
const firsts = byRound.filter(r => r.round === 1)
const lastFirst = max(firsts, 'finishedAt')

console.log(
  JSON.stringify({
    publishers,
    scheduler,
    concurrency,
    peakBatchConcurrency: max(backlog, 'activeBatches'),
    meanBatchConcurrency: queue.reduce((s, t) => s + t.finishedAt - t.startedAt, 0) / elapsedMs,
    posts: sum(records, 'bodyFiles'),
    messages: jobs.length,
    pairedBatches: queue.filter(t => t.batchSize === 2).length,
    startedAt,
    finishedAt,
    elapsedMs,
    postsPerSecond: (1000 * sum(records, 'bodyFiles')) / elapsedMs,
    invocations: invocationsByTrace.length,
    httpInvocations: http.length,
    queueInvocations: queue.length,
    cpuMs: sum(invocationsByTrace, 'cpuMs'),
    httpCpuMs: sum(http, 'cpuMs'),
    queueCpuMs: sum(queue, 'cpuMs'),
    peakCpuMs: max(invocationsByTrace, 'cpuMs'),
    httpPeakCpuMs: max(http, 'cpuMs'),
    queuePeakCpuMs: max(queue, 'cpuMs'),
    reads: reads(records),
    httpReads: reads(producers),
    queueReads: reads(jobs),
    writes: sum(records, 'writes'),
    httpWrites: sum(producers, 'writes'),
    queueWrites: sum(jobs, 'writes'),
    r2Puts: sum(records, 'r2Puts'),
    cold: sum(records, 'cold'),
    gets: sum(records, 'gets'),
    tokens: sum(records, 'tokens'),
    ...github(records),
    peakOwnerCallsPerMinute: max(byOwner, 'peakCallsPerMinute'),
    peakCallsAfterFirstMinute: github(records, startedAt + 60_000).peakCallsPerMinute,
    peakConsumerCallsPerMinute: github(jobs).peakCallsPerMinute,
    startSpreadMs: max(byOwner, 'startedAt') - startedAt,
    peakWaiting: max(backlog, 'waiting'),
    peakOutstanding: max(backlog, 'outstanding'),
    peakLogicalWaiting: max(backlog, 'logicalWaiting'),
    peakLogicalOutstanding: max(backlog, 'logicalOutstanding'),
    peakInFlight: max(backlog, 'inFlight'),
    peakReportedBacklog: reported.length ? max(reported, 'backlogCount') : null,
    peakSendBacklog: sends.length ? max(sends, 'sendBacklog') : null,
    meanWaiting: sum(byRound, 'transportWaitMs') / elapsedMs,
    meanOutstanding: jobs.reduce((s, r) => s + r.finishedAt - r.sentAt, 0) / elapsedMs,
    meanLogicalWaiting: sum(byRound, 'waitMs') / elapsedMs,
    meanLogicalOutstanding: byRound.reduce((s, r) => s + r.finishedAt - r.enqueuedAt, 0) / elapsedMs,
    waitMs: distribution(byRound, 'waitMs'),
    transportWaitMs: distribution(byRound, 'transportWaitMs'),
    claimSamples: claims.length,
    prestartedClaims: byRound.filter(r => r.consumerStartedAt < r.enqueuedAt).length,
    claimDelayMs: claims.length ? distribution(claims, 'claimDelayMs') : null,
    readyToClaimMs: claims.length ? distribution(claims, 'readyToClaimMs') : null,
    waitShare: sum(byRound, 'waitMs') / sum(byRound, 'syncMs'),
    firstWaitMs: distribution(firsts, 'waitMs'),
    releasesThroughLastFirst: milestones.filter(at => at <= lastFirst).length,
    firstSyncMs: distribution(byOwner, 'firstSyncMs'),
    producerMs: distribution(byRound, 'producerMs'),
    consumerMs: distribution(byRound, 'consumerMs'),
    syncMs: distribution(byRound, 'syncMs'),
    publisherMs: distribution(byOwner, 'elapsedMs'),
    halfAt,
    halfJain,
    halfMin: Math.min(...progress),
    halfMax: Math.max(...progress),
    p95RoundGap: roundGap.p95,
    maxRoundGap: roundGap.max,
    byOwner,
    byRound,
    backlog,
    invocationsByTrace,
  }),
)
