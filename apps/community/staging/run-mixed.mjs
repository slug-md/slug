// Run from a trusted terminal against one empty, authenticated deployment.
// Sources commit before their queue sends. Never retry an ambiguous write.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'

const origin = process.env.SLUG_STAGE_ORIGIN
const token = process.env.SLUG_BENCH_TOKEN
const scenario =
  /^https:\/\/slug-community-staging-x(shared10|shared25|shared50|limited25|limited50|steady50|hot|single10|faults)\.[a-z0-9-]+\.workers\.dev$/.exec(
    origin,
  )?.[1]
assert(scenario && /^[0-9a-f]{64}$/.test(token), 'Expected isolated mixed staging deployment and token')
const resume = process.argv[2] === '--resume'
assert.equal(process.argv.length, resume ? 3 : 2)
async function post(action = 'status', id = 0, attempt = 1) {
  const url = origin + '/__mix/' + action + '/' + id + '/' + randomBytes(8).toString('hex')
  const response = await fetch(url, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token},
    redirect: 'error',
    signal: AbortSignal.timeout(action === 'status' ? 15000 : 150000),
  })
  if (!response.ok) {
    const page = await response.text()
    if (
      action !== 'status' &&
      attempt < 5 &&
      ((response.status === 404 && page.includes('<title>Page not found</title>')) ||
        (response.status === 500 && page.includes('<title>Script not found | ')))
    ) {
      await sleep(500 * attempt)
      return post(action, id, attempt + 1)
    }
    throw Error('HTTP ' + response.status)
  }
  return response.json()
}

async function ready() {
  let passes = 0
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    const data = await Promise.all(Array.from({length: 4}, () => post().catch(() => null)))
    passes = data.every(r => r?.scenario === scenario) ? passes + 1 : 0
    if (passes === 3) return data[0]
    await sleep(1000)
  }
  throw Error('No stable staging route')
}

const first = await ready()
if (resume) assert(scenario !== 'faults', 'Use a fresh fault trial to preserve the cooldown snapshot')
const requested = new Set(
  first.records.filter(r => r.action !== 'consumer').map(r => r.action + '/' + (r.repoId ?? r.path.split('/')[3])),
)
if (!resume)
  assert(
    !first.sources.length && !first.records.length && !first.traces.length && !first.faults.length,
    'Expected an empty run',
  )
function send(action, id) {
  const key = action + '/' + id
  if (requested.has(key)) return
  requested.add(key)
  return post(action, id).catch(error => console.error('Inspect unconfirmed', key, error.message))
}
const start = first.records.length ? Math.min(...first.records.map(r => r.startedAt)) : Date.now()
// The cap applies to interactive producers in the load generator only.
// A queue consumer cap cannot limit the initial user-facing HTTP burst.
const waiting = [...first.sites]
const paced = scenario === 'steady50'
const parallel = paced ? 6 : scenario.startsWith('limited') ? 30 : waiting.length
let next = 0
async function connect() {
  while (waiting.length) {
    const {repoId} = waiting.shift()
    if (paced) {
      const now = Date.now()
      const due = Math.max(next, now)
      next = due + 500
      await sleep(due - now)
    }
    await send('connect', repoId)
  }
}
const connecting = Promise.all(Array.from({length: parallel}, connect))

let previous = 0
let change = Date.now()
let report = 0
let cooldown
let lastTick = Math.floor((Date.now() - start) / 60000)
let settled = 0
for (;;) {
  await sleep(2500)
  if (Date.now() - change > 180000 || Date.now() - start > 3600000)
    throw Error('No progress for three minutes. Check D1 and traces before --resume.')
  const data = await post().catch(error => console.error('Status unavailable', error.message))
  if (!data) continue
  assert.equal(data.scenario, scenario)
  const {records, sites, sources, traces, faults} = data
  const now = Date.now()
  const work = sources.length + records.reduce((n, r) => n + r.bodyFiles, 0)
  if (work > previous) {
    previous = work
    change = now
  }
  const deliveries = records.filter(r => r.action === 'consumer')
  const sends = records.reduce((n, r) => n + r.sends.length, 0)
  const pending = sends - deliveries.filter(r => r.outcome === 'ack' || r.attempts >= 4).length
  const complete = records.flatMap(r => r.completed).length
  const active = sources.some(s => s.lease_until)
  if (now - report > 10000) {
    console.error(
      new Date().toISOString(),
      scenario,
      sources.length,
      'connected',
      complete + '/' + sites.length,
      'ready',
      records.reduce((n, r) => n + r.bodyFiles, 0),
      'copies',
      pending,
      'in queue',
      traces.length,
      'traces',
    )
    report = now
  }
  if (sources.length !== sites.length) continue
  if (
    scenario === 'faults' &&
    !cooldown &&
    faults.length === 3 &&
    faults.every(f => sources.find(s => s.repo_id === f.repo_id)?.failures)
  ) {
    cooldown = sources
    for (const fault of faults) {
      const sibling = sites.find(s => s.owner === fault.owner && s.repoId !== fault.repo_id)
      send('probeSync', fault.repo_id)
      if (fault.kind !== 'unavailable') send('probeSync', sibling.repoId)
      send('probeConnect', fault.repo_id)
    }
  }
  // Exercise the real periodic handler at one-minute boundaries. The
  // healthy load cohorts isolate queue service unless wakeups run out.
  const tick = Math.floor((now - start) / 60000)
  if (tick > lastTick) {
    lastTick = tick
    if (complete < sites.length && (scenario === 'faults' || (!pending && !active))) send('tick', tick)
  }
  if (complete !== sites.length || active || pending || sources.some(s => s.pending || s.failures)) continue
  const paths = new Set(traces.map(t => t.path))
  if (
    records.some(r => !paths.has(r.tracePath)) ||
    records.filter(r => r.action !== 'consumer').length !== requested.size
  )
    continue
  if (scenario === 'faults') assert(cooldown, 'Missing cooldown snapshot')
  if (!settled) {
    settled = now
    continue
  }
  if (now - settled < 5000) continue
  await connecting
  console.log(JSON.stringify({...data, cooldown}))
  break
}
