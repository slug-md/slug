// A closed loop per publisher. Never replay an ambiguous producer response.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'

const args = process.argv.slice(2)
assert(args.length === 0 || (args.length === 1 && args[0] === '--resume'))
const origin = process.env.SLUG_STAGE_ORIGIN
const target =
  /^https:\/\/slug-community-staging-(?:s(10|25|50)|m([do])([124])-(10|25|50))(?:-t[23])?\.[a-z0-9-]+\.workers\.dev$/.exec(
    origin,
  )
assert(target, 'Expected an isolated sustained-import deployment')
const publishers = Number(target[1] ?? target[4])
const token = process.env.SLUG_BENCH_TOKEN
assert(/^[0-9a-f]{64}$/.test(token), 'Expected SLUG_BENCH_TOKEN')
const rounds = 5
const posts = 100

async function request(action, owner, round, attempt = 1) {
  const path = '/__sustain/' + action + '/' + owner + '/' + round + '/' + randomBytes(8).toString('hex')
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token},
    redirect: 'error',
    signal: AbortSignal.timeout(action === 'status' ? 10_000 : 120_000),
  })
  if (!response.ok) {
    // A new workers.dev hostname may reach an edge without the script
    // yet. Only retry a routing error issued before the Worker ran.
    const page = await response.text()
    if (
      action === 'start' &&
      attempt < 6 &&
      ((response.status === 404 && page.includes('<title>Page not found</title>')) ||
        (response.status === 500 && page.includes('<title>Script not found | ')))
    ) {
      console.error('Route unavailable before start', owner, round, response.status)
      await sleep(attempt * 500)
      return request(action, owner, round, attempt + 1)
    }
    throw Object.assign(Error('Request failed'), {code: 'HTTP ' + response.status})
  }
  return response.json()
}

// Never replace a pending producer on a failed response. Its D1 transaction
// may already have committed and the queue may have started consuming it.
const pending = new Map()
function failure(error) {
  return error.code ?? error.cause?.code ?? error.name
}
function start(owner, round) {
  const key = owner + '/' + round
  pending.set(key, Date.now())
  request('start', owner, round)
    .then(record => {
      assert.equal(record.owner, owner)
      assert.equal(record.round, round)
      assert.equal(record.action, round === 1 ? 'connect' : 'sync')
    })
    .catch(error => {
      console.error('Unconfirmed start', key, failure(error), 'Checking D1 without replay.')
    })
}

function advance({records, sources, traces}) {
  const byOwner = new Map(sources.map(source => [source.author_id, source]))
  assert.equal(byOwner.size, sources.length)
  for (const source of sources) assert.equal(source.failures, 0, 'Import failed for publisher ' + source.author_id)
  const progress = new Map()
  for (const event of records) {
    const {owner, round, action, bodyFiles, queued} = event
    assert(Number.isInteger(owner) && owner >= 1 && owner <= publishers)
    assert(Number.isInteger(round) && round >= 1 && round <= rounds)
    assert(Number.isInteger(bodyFiles) && bodyFiles > 0 && [0, 1].includes(queued))
    const key = owner + '/' + round
    const state = progress.get(key) ?? {producer: false, bodies: 0, completed: false}
    if (action === 'consumer') {
      assert.equal(event.attempts, 1, 'Unexpected redelivery ' + key)
      if (!queued) {
        assert(!state.completed, 'Duplicate completion ' + key)
        state.completed = true
      }
    } else {
      assert.equal(action, round === 1 ? 'connect' : 'sync')
      assert(!state.producer && queued === 1, 'Duplicate or failed start ' + key)
      state.producer = true
      pending.delete(key)
    }
    state.bodies += bodyFiles
    assert(state.bodies <= posts, 'Repeated body imports ' + key)
    progress.set(key, state)
  }
  let completed = 0
  for (let owner = 1; owner <= publishers; owner++) {
    const source = byOwner.get(owner)
    for (let round = 1; round <= rounds; round++) {
      const key = owner + '/' + round
      const state = progress.get(key)
      // Consumer progress, producer telemetry and D1 counts can be visible
      // in different orders. Wait for all three before starting new work.
      if (state?.producer && state.completed && state.bodies === posts) {
        completed++
        continue
      }
      const previous = (round - 1) * posts
      const eligible = round === 1 ? !source : source?.indexed === previous && source.ready === previous
      if (!state && !pending.has(key) && eligible) start(owner, round)
      break
    }
  }
  for (const [key, sent] of pending) {
    if (Date.now() - sent > 120_000) throw Error('Missing producer ' + key + '. Inspect D1 before --resume.')
  }
  if (completed !== publishers * rounds) return false
  const paths = new Set(traces.map(trace => trace.path))
  if (records.some(event => !paths.has(event.tracePath))) return false
  return (
    sources.length === publishers &&
    sources.every(source => !source.lease_until && source.indexed === posts * rounds && source.ready === posts * rounds)
  )
}

async function collect() {
  // Wait for more than one successful route before launching a burst.
  if (!args.length) {
    let passes = 0
    const deadline = Date.now() + 180_000
    while (passes < 3) {
      if (Date.now() > deadline) throw Error('Staging hostname is not ready')
      const probes = await Promise.all(Array.from({length: 5}, () => request('status', 0, 0).catch(() => null)))
      passes = probes.every(probe => probe?.publishers === publishers) ? passes + 1 : 0
      await sleep(1000)
    }
  }
  let first = true
  let lastReport = 0
  let lastProgress = Date.now()
  let seen = 0
  while (Date.now() - lastProgress < 180_000) {
    const now = Date.now()
    const status = await request('status', 0, 0).catch(error => {
      console.error('Retrying status', failure(error))
    })
    if (status) {
      assert.equal(status.publishers, publishers)
      if (target[2]) {
        assert.equal(status.scheduler, target[2] === 'd' ? 'direct' : 'oldest')
        assert.equal(status.concurrency, Number(target[3]))
      }
      const {records, sources, traces} = status
      if (first && !args.length)
        assert(
          !records.length && !sources.length && !traces.length,
          'Use an empty deployment or inspect D1 before --resume.',
        )
      first = false
      if (records.length + traces.length > seen) {
        seen = records.length + traces.length
        lastProgress = Date.now()
      }
      const done = advance(status)
      if (now - lastReport >= 10_000 || done) {
        const complete = records.filter(r => r.action === 'consumer' && !r.queued).length
        console.error(
          new Date().toISOString(),
          publishers,
          'publishers',
          complete + '/' + publishers * rounds,
          'rounds',
          traces.length,
          'traces',
        )
        lastReport = now
      }
      if (done) return status
    }
    await sleep(Math.max(0, now + 1000 - Date.now()))
  }
  throw Error('No progress for three minutes. Check D1, queue deliveries and tail traces before --resume.')
}

console.log(JSON.stringify(await collect()))
