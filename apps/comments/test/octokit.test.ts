import {generateKeyPairSync} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {unstable_dev, unstable_readConfig} from 'wrangler'

let server: Awaited<ReturnType<typeof unstable_dev>>
beforeAll(async () => {
  const config = unstable_readConfig({config: fileURLToPath(new URL('../worker/wrangler.jsonc', import.meta.url))})
  const key = generateKeyPairSync('rsa', {modulusLength: 2048})
    .privateKey.export({type: 'pkcs8', format: 'pem'})
    .toString()
  server = await unstable_dev(fileURLToPath(new URL('./octokit-worker.ts', import.meta.url)), {
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    vars: {KEY: key},
    ip: '127.0.0.1',
    port: 0,
    inspectorPort: 0,
    local: true,
    persist: false,
    experimental: {disableExperimentalWarning: true, disableDevRegistry: true, watch: false},
  })
}, 20000)
afterAll(async () => {
  await server?.stop()
})

async function call(path: string, signal = AbortSignal.timeout(4000)) {
  const response = await fetch('http://127.0.0.1:' + server.port + path, {signal})
  expect(response.status).toBe(200)
  return response.json()
}
it('completes concurrent reader requests in workerd', async () => {
  const results = await Promise.all(Array.from({length: 16}, () => call('/reader')))
  for (const result of results) expect(result).toMatchObject({data: {ok: true}, attempts: 1})
})
it('completes concurrent installation reads when the original caller disconnects', async () => {
  const controller = new AbortController()
  const first = call('/installation', controller.signal)
  await expect.poll(() => call('/pending'), {interval: 10}).toBe(true)
  const others = Promise.all(Array.from({length: 16}, () => call('/installation')))
  const aborted = expect(first).rejects.toMatchObject({name: 'AbortError'})
  controller.abort()
  await aborted
  for (const result of await others) expect(result).toMatchObject({data: {ok: true}, attempts: 1, tokens: 1})
})
it('shares an anonymous thread read across a caller disconnect and fetches again after completion', async () => {
  const controller = new AbortController()
  const first = call('/thread', controller.signal)
  await expect.poll(() => call('/counts'), {interval: 10}).toEqual({callers: 1, reads: 1})
  const aborted = expect(first).rejects.toMatchObject({name: 'AbortError'})
  controller.abort()
  await aborted

  const followers = Promise.all(Array.from({length: 8}, () => call('/thread')))
  try {
    await expect.poll(() => call('/counts'), {interval: 10}).toMatchObject({callers: 9})
  } finally {
    expect(await call('/release')).toEqual({reads: 1, waits: 1})
  }
  for (const thread of await followers) expect(thread).toMatchObject({id: 'discussion', upvoteCount: 1})
  expect(await call('/thread')).toMatchObject({id: 'discussion', upvoteCount: 2})
})
it('retries a failed query once and never replays a failed mutation', async () => {
  expect(await call('/query')).toMatchObject({attempts: 2, error: expect.stringContaining('unavailable')})
  expect(await call('/mutation')).toMatchObject({attempts: 1, error: expect.stringContaining('unavailable')})
  expect(await call('/limited')).toMatchObject({attempts: 1, delay: 17})
})
