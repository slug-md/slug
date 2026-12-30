// Collect NDJSON. Never put the authorization token in a URL or a log.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
const args = process.argv.slice(2)
const queue = args.includes('--queue')
const origin = process.env.SLUG_STAGE_ORIGIN
const hostname = queue
  ? /^https:\/\/slug-community-staging-q[1-6]\.[a-z0-9-]+\.workers\.dev$/
  : /^https:\/\/slug-community-staging(?:-t[23])?\.[a-z0-9-]+\.workers\.dev$/
assert(hostname.test(origin))
const token = process.env.SLUG_BENCH_TOKEN
assert(/^[0-9a-f]{64}$/.test(token))
async function invoke(action, size, timeout = 120000) {
  assert(!queue || action !== 'tick', 'Queue trials must advance through the consumer')
  const path = '/__bench/' + action + '/' + size + '/' + randomBytes(8).toString('hex')
  const start = performance.now()
  const response = await fetch(origin + path, {
    method: 'POST',
    redirect: 'error',
    headers: {Authorization: 'Bearer ' + token},
    signal: AbortSignal.timeout(timeout),
  })
  const text = await response.text()
  // A newly deployed hostname may still be propagating. Only status is
  // safe to replay without checking whether a mutation already committed.
  if (action === 'status' && (response.status === 404 || response.status >= 500)) return null
  if (!response.ok) throw Error(path + ' ' + response.status + ' ' + text.slice(0, 300))
  const result = JSON.parse(text)
  assert.equal(result.action, action)
  assert.equal(result.size, size)
  if (action === 'status') return result
  console.log(
    JSON.stringify({
      path,
      clientMs: Math.round(performance.now() - start),
      colo: response.headers.get('CF-Ray')?.split('-').at(-1),
      ...result,
    }),
  )
  assert.equal(result.gets, 3 * result.verification)
  if (queue && action === 'connect') assert.equal(result.queued, 2, 'Expected both sources to enqueue a continuation')
  if (action !== 'warm') {
    const media = action === 'media' || action === 'cached'
    if (action === 'tick') assert([1, 2].includes(result.verification))
    else assert.equal(result.verification, media ? 0 : 2)
    if (media) {
      assert.equal(result.mediaCount, 6)
      assert.equal(result.files, action === 'media' ? 6 : 0)
      assert.equal(result.r2Puts, result.files)
      assert.equal(result.r2Gets, action === 'media' ? 12 : 6)
      assert(result.mediaBytes > 0)
    }
    assert.equal(result.results.length, 2)
    for (const row of result.results) {
      assert.equal(row.failures, 0)
      assert.equal(row.indexed, media || action === 'edit' ? size + 1 : size)
      if (media || action === 'edit' || action === 'poll') assert.equal(row.ready, row.indexed)
    }
  }
  return result
}

async function waitForConsumers(size, connectedBodies) {
  const deadline = Date.now() + 15 * 60_000
  while (Date.now() + 2000 < deadline) {
    await sleep(2000)
    // Progress probes are read-only. A dropped connection must never cause
    // the runner to replay an accepted connection, edit or queue message.
    const status = await invoke('status', size, Math.max(1, Math.min(30000, deadline - Date.now()))).catch(error => {
      if (error.name === 'TimeoutError' || (error instanceof TypeError && error.cause)) return null
      throw error
    })
    if (!status) continue
    const {results, records} = status
    assert.equal(results.length, 2)
    for (const row of results) {
      assert.equal(row.failures, 0)
      assert.equal(row.indexed, size)
      assert(Number.isSafeInteger(row.ready) && row.ready >= 0 && row.ready <= size)
    }
    // Consumers can commit before their telemetry reaches D1. Include both
    // initial jobs and every follow-up before reporting the trial complete.
    let sent = 2
    let copied = connectedBodies
    const paths = new Set()
    for (const record of records) {
      assert.equal(record.action, 'consumer')
      assert.equal(record.size, size)
      assert(record.path.startsWith('/__bench/consumer/' + size + '/') && !paths.has(record.path))
      paths.add(record.path)
      assert.equal(record.attempts, 1, 'Unexpected queue redelivery')
      assert.equal(record.verification, 1)
      assert.equal(record.gets, 3)
      assert([0, 1].includes(record.queued))
      assert(Number.isSafeInteger(record.bodyFiles) && record.bodyFiles > 0)
      sent += record.queued
      copied += record.bodyFiles
    }
    // A follow-up may write its statistics before its parent's telemetry.
    // Require the matching count once all logical copies have arrived.
    assert(copied <= 2 * size, 'Repeated article downloads in queue trial')
    if (records.length === sent && copied === 2 * size && results.every(row => row.ready === size)) {
      for (const record of records) console.log(JSON.stringify(record))
      return
    }
  }
  throw Error('Timed out waiting for queue completion and telemetry for ' + size + ' posts')
}

let previousSize
for (const arg of args.filter(arg => arg !== '--queue')) {
  const [count, only] = arg.split('/')
  const size = Number(count)
  assert([100, 1000, 10000].includes(size))
  // All sizes reuse the same two publishers. Separate trials outside the
  // measured phases so the previous size cannot consume their next slot.
  if (queue && previousSize && previousSize !== size) await sleep(6500)
  previousSize = size
  if (only && only !== 'resume') {
    await invoke(only, size)
    continue
  }
  const existing = await invoke('warm', size)
  if (only === 'resume') assert.equal(existing.results.length, 2)
  else assert.equal(existing.results.length, 0, 'Run on empty sources only')
  const connection = only === 'resume' ? null : await invoke('connect', size)
  if (queue) {
    // Each rich fixture starts with eight interactive copies per blog.
    await waitForConsumers(size, connection?.bodyFiles ?? 16)
  } else {
    let rows = connection?.results ?? existing.results
    while (rows.some(row => row.ready < size)) {
      const next = (await invoke('tick', size)).results
      for (const [i, row] of next.entries()) assert(row.ready > rows[i].ready || row.ready === size)
      rows = next
    }
  }
  // Each forced hourly pull uses the same owner gate as the consumer.
  if (queue) await sleep(6500)
  await invoke('poll', size)
  if (queue) await sleep(6500)
  await invoke('edit', size)
  if (existing.r2) {
    await invoke('media', size)
    await invoke('cached', size)
  }
}
