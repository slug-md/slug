import {createHash, randomBytes} from 'node:crypto'
import {expect, it, vi} from 'vitest'
import {verifyFixture} from '../staging/verification'
import readOnly, {type Stage} from '../staging/entry'
import measure from '../staging/measure'

vi.mock('vinext/server/pages-router-entry', () => ({default: {}}))

const origin = 'https://staging.example'
it('verifies concurrent fixtures with no live GitHub requests or shared counters', async () => {
  const deny = vi.fn(() => {
    throw Error('Unexpected network request')
  })
  vi.stubGlobal('fetch', deny)
  try {
    const lookup = (owner: string) =>
      verifyFixture(new Request(origin + '/auth/pages?owner=' + owner + '&repo=posts100'))
    const results = await Promise.all([lookup('writer1'), lookup('writer2')])
    for (const [index, response] of results.entries()) {
      expect(response.headers.get('X-GitHub-Gets')).toBe('3')
      expect(response.headers.get('X-GitHub-Tokens')).toBe('1')
      expect(await response.json()).toMatchObject({
        repoId: 1001 + index,
        ownerId: index + 1,
        owner: 'writer' + (index + 1),
      })
    }
    expect((await lookup('writer1')).headers.get('X-GitHub-Tokens')).toBe('0')
    expect((await lookup('another')).status).toBe(404)
    expect(deny).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('isolates staging mutations and excludes the entire benchmark from the read-only build', async () => {
  const token = randomBytes(32).toString('hex')
  const stage = {
    ...({} as Stage),
    BENCH_HASH: createHash('sha256').update(token).digest('hex'),
    PACKED: true,
    FIXTURES: {fetch: vi.fn()},
  }
  const url = origin + '/__bench/connect/100/0000000000000000'
  const post = {method: 'POST', headers: {Authorization: 'Bearer ' + token}}
  expect((await readOnly.fetch(new Request(url, post), stage)).status).toBe(405)
  expect((await measure.fetch(new Request(url, {method: 'POST'}), stage)).status).toBe(404)
  expect((await measure.fetch(new Request(url, {...post, method: 'GET'}), stage)).status).toBe(404)
  expect((await measure.fetch(new Request(url.replace('/100/', '/200/'), post), stage)).status).toBe(404)
  expect((await measure.fetch(new Request(origin + '/api/deployments', post), stage)).status).toBe(405)
  expect((await measure.fetch(new Request(origin + '/auth/login'), stage)).status).toBe(404)
  expect(stage.FIXTURES.fetch).not.toHaveBeenCalled()
})
