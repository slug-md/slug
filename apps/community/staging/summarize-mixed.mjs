// One mixed run includes every delivery, even when a paced owner leaves a
// wakeup with nothing to claim. A scheduled recovery can finish many blogs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {assessCooldowns} from './assess-cooldowns.mjs'

const filename = process.argv[2]
assert(filename, 'Expected a mixed staging run JSON file')
const data = JSON.parse(readFileSync(filename === '-' ? 0 : filename, 'utf8'))
const {scenario, sites, sources, records, traces} = data
const ascending = (a, b) => a - b
const sum = (rows, field) => rows.reduce((total, r) => total + r[field], 0)
const max = (rows, field) => Math.max(...rows.map(r => r[field]))
const minimum = values => (values.length ? Math.min(...values) : null)
const background = row => row.action === 'consumer' || row.action === 'tick'
const countBy = (rows, field) =>
  Object.fromEntries(
    Array.from(
      Map.groupBy(rows, r => r[field]),
      ([k, v]) => [k, v.length],
    ),
  )

function distribution(rows, field) {
  const values = rows
    .map(r => r[field])
    .filter(v => v != null)
    .sort(ascending)
  const n = values.length
  if (!n) return null
  return {
    min: values[0],
    p50: (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2,
    p95: values[Math.ceil(n * 0.95) - 1],
    max: values.at(-1),
  }
}

// Each request is timed by the fixture transport. Count (t - 60 s, t].
function peak(calls, interval = 60000) {
  const times = calls.map(c => c.at).sort(ascending)
  let first = 0
  let high = 0
  for (const [i, t] of times.entries()) {
    while (t - times[first] >= interval) first++
    high = Math.max(high, i + 1 - first)
  }
  return high
}

function traffic(calls) {
  // The App JWT is used for installation lookup and token creation.
  // Only the repository and Pages GETs use the installation token.
  const authenticated = calls.filter(c => c.kind === 'repo' || c.kind === 'pages')
  const automatic = calls.filter(background)
  return {
    simulatedCalls: calls.length,
    peakCallsPerMinute: peak(calls),
    peakCallsPerSecond: peak(calls, 1000),
    backgroundCalls: automatic.length,
    peakBackgroundCallsPerMinute: peak(automatic),
    authenticatedCalls: authenticated.length,
    peakAuthenticatedCallsPerMinute: peak(authenticated),
    peakBackgroundAuthenticatedCallsPerMinute: peak(authenticated.filter(background)),
    callsByKind: countBy(calls, 'kind'),
    // Secondary limits can apply per endpoint. Maxima are independent,
    // and the fixture cannot tell us the server's point cost.
    peakCallsPerMinuteByKind: Object.fromEntries(
      Array.from(
        Map.groupBy(calls, c => c.kind),
        ([kind, group]) => [kind, peak(group)],
      ),
    ),
    callsByStatus: countBy(calls, 'status'),
  }
}

function gaps(checks, field) {
  const times = checks.map(c => c[field]).sort(ascending)
  return times.slice(1).map((t, i) => t - times[i])
}

const siteById = new Map(sites.map(s => [s.repoId, s]))
assert(sites.length > 0 && siteById.size === sites.length, 'Missing or duplicate repository')
assert.equal(sources.length, sites.length, 'Incomplete source list')
assert.equal(new Set(sources.map(s => s.repo_id)).size, sites.length, 'Duplicate source')
for (const source of sources) {
  const site = siteById.get(source.repo_id)
  assert(site && site.owner === source.author_id, 'Unexpected source ' + source.repo_id)
  assert(source.pending === 0 && source.failures === 0 && source.lease_until === 0, 'Unfinished source ' + site.repoId)
  for (const key of ['indexed', 'ready']) if (key in source) assert.equal(source[key], site.size, 'Incomplete ' + key)
}
const posts = sum(sites, 'size')
const connects = records.filter(r => r.action === 'connect')
const jobs = records.filter(r => r.action === 'consumer')
const checks = []
const calls = []
const completions = new Map()
const paths = new Set()
for (const r of records) {
  assert(
    !r.error && ['connect', 'consumer', 'tick', 'probeSync', 'probeConnect'].includes(r.action),
    'Invalid import event',
  )
  assert(typeof r.path === 'string' && !paths.has(r.path), 'Missing or duplicate record path')
  paths.add(r.path)
  for (const key of ['startedAt', 'finishedAt', 'reads', 'writes', 'bodyFiles', 'r2Puts', 'r2Bytes'])
    assert(Number.isSafeInteger(r[key]) && r[key] >= 0, 'Invalid ' + key + ' for ' + r.path)
  assert(r.finishedAt >= r.startedAt)
  if (r.action === 'consumer') {
    assert([1, 2].includes(r.batchSize) && ['ack', 'retry'].includes(r.outcome))
    assert(Number.isInteger(r.attempts) && r.attempts > 0 && Number.isSafeInteger(r.sentAt))
  }
  for (const send of r.sends) assert(siteById.has(send.repoId) && Number.isSafeInteger(send.at), 'Invalid queue send')
  for (const id of r.completed) {
    assert(siteById.has(id) && !completions.has(id), 'Unknown or duplicate completion ' + id)
    assert(
      r.checks.some(c => c.repoId === id && c.status === 200),
      'Missing final verification for ' + id,
    )
    completions.set(id, r)
  }
  for (const c of r.checks) {
    assert(Number.isSafeInteger(c.at) && Number.isInteger(c.status), 'Invalid verification')
    if (background(r)) {
      assert(siteById.has(c.repoId) && Number.isSafeInteger(c.slot) && c.slot > 0, 'Missing automated claim slot')
      checks.push(c)
    }
  }
  for (const c of r.calls) {
    assert(['installation', 'token', 'repo', 'pages'].includes(c.kind))
    assert(Number.isSafeInteger(c.at) && Number.isInteger(c.status), 'Invalid simulated request')
    const site = siteById.get(c.repoId)
    if (site || r.action !== 'probeConnect')
      assert.equal(site?.installationId, c.installationId, 'Wrong installation for ' + c.repoId)
    calls.push({...c, action: r.action})
  }
  // A tick can have several overlapping verifications. Their completion
  // order need not match the order the fixture observed their requests.
  assert.deepEqual(
    r.calls
      .filter(c => c.kind === 'installation')
      .map(c => c.repoId)
      .sort(ascending),
    r.checks.map(c => c.repoId).sort(ascending),
    'Missing or misattributed simulated lookup',
  )
  if (r.verification != null) assert.equal(r.verification, r.checks.length, 'Missing verification')
  if (r.gets != null) assert.equal(r.gets + r.tokens, r.calls.length, 'Missing simulated requests')
}
assert.equal(sum(records, 'bodyFiles'), posts, 'Incomplete or repeated article copies')
assert.equal(connects.length, sites.length, 'Expected one connect per repository')
assert.equal(completions.size, sites.length, 'Missing repository completion')

// A message has its own importer counters. CPU belongs to the whole batch.
const tail = new Map(traces.map(t => [t.path, t]))
assert.equal(tail.size, traces.length, 'Duplicate trace')
const batches = Map.groupBy(records, r => r.tracePath)
const queue = []
for (const [path, batch] of batches) {
  const t = tail.get(path)
  assert(t?.outcome === 'ok' && Number.isFinite(t.cpu_ms) && t.cpu_ms >= 0, 'Missing or failed trace ' + path)
  for (const r of batch) {
    assert.equal(r.action, batch[0].action)
    assert.equal(batch.length, r.action === 'consumer' ? r.batchSize : 1, 'Incomplete or duplicate trace join')
  }
  if (batch[0].action === 'consumer')
    queue.push({
      startedAt: Math.min(...batch.map(r => r.startedAt)),
      finishedAt: max(batch, 'finishedAt'),
      cpuMs: t.cpu_ms,
    })
}
assert.equal(batches.size, tail.size, 'Unmatched trace')
const backlog = jobs.filter(j => j.backlogCount != null)
const overlaps = queue.map(q => queue.filter(t => t.startedAt <= q.startedAt && q.startedAt < t.finishedAt).length)

const byRepo = sites.map(site => {
  const {repoId} = site
  const start = connects.find(r => r.repoId === repoId)
  const end = completions.get(repoId)
  assert(start && start.startedAt <= end.finishedAt, 'Missing or late connect ' + repoId)
  const automatic = checks.filter(c => c.repoId === repoId)
  const first = minimum(automatic.map(c => c.at))
  const sent = start.sends.find(s => s.repoId === repoId)
  if (end !== start) assert(sent && first !== null, 'Missing send or automated check ' + repoId)
  return {
    ...site,
    startedAt: start.startedAt,
    finishedAt: end.finishedAt,
    syncMs: end.finishedAt - start.startedAt,
    firstWaitMs: sent && first !== null ? Math.max(0, first - sent.at) : null,
    automatedChecks: automatic.length,
    completedBy: end.action,
  }
})
const startedAt = Math.min(...byRepo.map(r => r.startedAt))
const finishedAt = max(byRepo, 'finishedAt')
const elapsedMs = finishedAt - startedAt
assert(elapsedMs > 0)
const bySize = Array.from(
  Map.groupBy(byRepo, r => r.size),
  ([size, group]) => ({
    size,
    repositories: group.length,
    syncMs: distribution(group, 'syncMs'),
    firstWaitMs: distribution(group, 'firstWaitMs'),
  }),
).sort((a, b) => a.size - b.size)

// Compare consecutive automated reservations within each installation.
// Connects and probes still count towards traffic, never towards pacing.
const underSix = ms => ms < 6000
const byInstallation = Array.from(
  Map.groupBy(byRepo, r => r.installationId),
  ([installationId, group]) => {
    const automatic = checks.filter(c => siteById.get(c.repoId).installationId === installationId)
    const requests = calls.filter(c => c.installationId === installationId)
    const slots = gaps(automatic, 'slot')
    const starts = gaps(automatic, 'at')
    const lookups = gaps(
      requests.filter(c => background(c) && c.kind === 'installation'),
      'at',
    )
    return {
      installationId,
      repositories: group.length,
      posts: sum(group, 'size'),
      automatedChecks: automatic.length,
      spacingPairs: slots.length,
      minSlotGapMs: minimum(slots),
      slotGapsUnder6s: slots.filter(underSix).length,
      minVerificationGapMs: minimum(starts),
      verificationGapsUnder6s: starts.filter(underSix).length,
      minLookupGapMs: minimum(lookups),
      lookupGapsUnder6s: lookups.filter(underSix).length,
      ...traffic(requests),
    }
  },
)
const lowestGap = field => minimum(byInstallation.map(i => i[field]).filter(g => g !== null))
console.log(
  JSON.stringify({
    scenario,
    repositories: sites.length,
    cooldowns: scenario === 'faults' ? assessCooldowns(data) : undefined,
    connectCalls: connects.reduce((n, r) => n + r.calls.length, 0),
    startSpreadMs: max(connects, 'startedAt') - startedAt,
    peakConnects: Math.max(
      ...connects.map(c => connects.filter(r => r.startedAt <= c.startedAt && r.finishedAt > c.startedAt).length),
    ),
    installations: byInstallation.length,
    posts,
    startedAt,
    finishedAt,
    elapsedMs,
    postsPerSecond: (posts * 1000) / elapsedMs,
    syncMs: distribution(byRepo, 'syncMs'),
    firstWaitMs: distribution(byRepo, 'firstWaitMs'),
    invocations: traces.length,
    queueInvocations: queue.length,
    messages: jobs.length,
    sends: records.flatMap(r => r.sends).length,
    retries: jobs.filter(r => r.outcome === 'retry').length,
    redeliveries: jobs.filter(r => r.attempts > 1).length,
    noops: jobs.filter(r => !r.checks.length).length,
    peakBatchConcurrency: Math.max(0, ...overlaps),
    peakReportedBacklog: backlog.length ? max(backlog, 'backlogCount') : null,
    cpuMs: sum(traces, 'cpu_ms'),
    peakCpuMs: max(traces, 'cpu_ms'),
    queueCpuMs: sum(queue, 'cpuMs'),
    reads: sum(records, 'reads'),
    writes: sum(records, 'writes'),
    r2Puts: sum(records, 'r2Puts'),
    r2Bytes: sum(records, 'r2Bytes'),
    ...traffic(calls),
    peakInstallationCallsPerMinute: max(byInstallation, 'peakCallsPerMinute'),
    peakInstallationAuthenticatedCallsPerMinute: max(byInstallation, 'peakAuthenticatedCallsPerMinute'),
    peakInstallationBackgroundCallsPerMinute: max(byInstallation, 'peakBackgroundCallsPerMinute'),
    peakInstallationBackgroundAuthenticatedCallsPerMinute: max(
      byInstallation,
      'peakBackgroundAuthenticatedCallsPerMinute',
    ),
    automatedChecks: checks.length,
    spacingPairs: sum(byInstallation, 'spacingPairs'),
    minSlotGapMs: lowestGap('minSlotGapMs'),
    slotGapsUnder6s: sum(byInstallation, 'slotGapsUnder6s'),
    minVerificationGapMs: lowestGap('minVerificationGapMs'),
    verificationGapsUnder6s: sum(byInstallation, 'verificationGapsUnder6s'),
    minLookupGapMs: lowestGap('minLookupGapMs'),
    lookupGapsUnder6s: sum(byInstallation, 'lookupGapsUnder6s'),
    bySize,
    byInstallation,
    byRepo,
  }),
)
