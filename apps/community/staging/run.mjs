// Collect NDJSON. Never put the authorization token in a URL or a log.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
const origin = process.env.SLUG_STAGE_ORIGIN
assert(/^https:\/\/slug-community-staging(?:-t[23])?\.[a-z0-9-]+\.workers\.dev$/.test(origin))
const token = process.env.SLUG_BENCH_TOKEN
assert(/^[0-9a-f]{64}$/.test(token))
async function invoke(action, size) {
  const path = '/__bench/' + action + '/' + size + '/' + randomBytes(8).toString('hex')
  const start = performance.now()
  const response = await fetch(origin + path, {
    method: 'POST',
    redirect: 'error',
    headers: {Authorization: 'Bearer ' + token},
    signal: AbortSignal.timeout(120000),
  })
  const text = await response.text()
  if (!response.ok) throw Error(path + ' ' + response.status + ' ' + text.slice(0, 300))
  const result = JSON.parse(text)
  console.log(
    JSON.stringify({
      path,
      clientMs: Math.round(performance.now() - start),
      colo: response.headers.get('CF-Ray')?.split('-').at(-1),
      ...result,
    }),
  )
  assert.equal(result.gets, 3 * result.verification)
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
for (const arg of process.argv.slice(2)) {
  const [count, only] = arg.split('/')
  const size = Number(count)
  assert([100, 1000, 10000].includes(size))
  if (only && only !== 'resume') {
    await invoke(only, size)
    continue
  }
  const existing = await invoke('warm', size)
  if (only === 'resume') assert.equal(existing.results.length, 2)
  else assert.equal(existing.results.length, 0, 'Run on empty sources only')
  let rows = only === 'resume' ? existing.results : (await invoke('connect', size)).results
  while (rows.some(row => row.ready < size)) {
    const next = (await invoke('tick', size)).results
    for (const [i, row] of next.entries()) assert(row.ready > rows[i].ready || row.ready === size)
    rows = next
  }
  await invoke('poll', size)
  await invoke('edit', size)
  if (existing.r2) {
    await invoke('media', size)
    await invoke('cached', size)
  }
}
