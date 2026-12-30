import {COMMUNITY_MANIFEST, parseCommunityRoot} from '@slug/contract'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {mixedSite, mixedSites} from '../staging/mix'
import {richPages} from '../staging/rich-pages'
import {verifyFixture, type MixedCall} from '../staging/verification'

const network = vi.fn(() => {
  throw Error('Unexpected network request')
})
beforeEach(() => {
  vi.stubGlobal('fetch', network)
})
afterEach(() => {
  vi.unstubAllGlobals()
  expect(network).not.toHaveBeenCalled()
})

async function verify(owner: string, repo: string, fault?: string) {
  const request = new Request('https://staging.example/auth/pages?owner=' + owner + '&repo=' + repo, {
    headers: fault ? {'X-Mix-Fault': fault} : {},
  })
  const response = await verifyFixture(request)
  const calls: MixedCall[] = JSON.parse(response.headers.get('X-Mix-Calls') ?? '[]')
  return {response, calls}
}

it('shares an installation token across distinct repositories and reports every simulated request', async () => {
  const a = await verify('writer150', 'mixS')
  const b = await verify('writer150', 'mixL')
  expect(a.calls.map(c => c.kind)).toEqual(['installation', 'token', 'repo', 'pages'])
  expect(b.calls.map(c => c.kind)).toEqual(['installation', 'repo', 'pages'])
  for (const [result, repo] of [
    [a, 'mixS'],
    [b, 'mixL'],
  ] as const) {
    const {repoId, installationId} = mixedSite('writer150', repo)!
    expect(await result.response.json()).toMatchObject({ownerId: 150, repo, repoId})
    expect(
      result.calls.every(c => c.repoId === repoId && c.installationId === installationId && c.status === 200),
    ).toBe(true)
    expect(result.response.headers.get('X-GitHub-Times')).toBe(JSON.stringify(result.calls.map(c => c.at)))
  }
  expect(a.calls[0].installationId).toBe(b.calls[0].installationId)
  expect(a.calls[0].repoId).not.toBe(b.calls[0].repoId)
})

it('maps simulated GitHub errors through Comments backoff without replay or a Pages call', async () => {
  const outcomes = await Promise.all(
    ['primary', 'secondary', 'unavailable'].map((fault, index) => verify('writer' + (index + 1), 'mixM', fault)),
  )
  for (const [index, {response, calls}] of outcomes.entries()) {
    expect(response.status).toBe([429, 429, 503][index])
    const delay = Number(response.headers.get('Retry-After'))
    if (index === 0) expect([90, 91]).toContain(delay)
    else expect(delay).toBe(75)
    expect(calls.filter(c => c.kind !== 'token').map(c => [c.kind, c.status])).toEqual([
      ['installation', 200],
      ['repo', [403, 429, 503][index]],
    ])
    expect(response.headers.get('X-GitHub-Gets')).toBe('2')
  }
  expect((await verify('writer1', 'mixM')).response.status).toBe(200)
  const legacy = await verify('writer1', 'stream', 'primary')
  expect(legacy.response.status).toBe(200)
  expect(legacy.calls).toEqual([])
  expect((await verify('writer151', 'mixS')).response.status).toBe(404)
})

it('serves immutable mixed manifests at all three sizes and preserves legacy publisher bounds', async () => {
  const root = (owner: string, repo: string, edited = false) =>
    richPages(new Request('https://' + owner + '.example/' + repo + '/' + COMMUNITY_MANIFEST), edited)
  for (const [name, size] of [
    ['mixS', 100],
    ['mixM', 100],
    ['mixL', 1000],
    ['mixXL', 10000],
  ] as const) {
    const text = await root('writer150', name).text()
    const data = parseCommunityRoot(JSON.parse(text))
    expect(data.repo).toBe(name)
    expect(data.version === 1 ? data.articles.length : data.parts.reduce((s, p) => s + p.count, 0)).toBe(size)
    const cached = root('writer150', name, true)
    expect(cached.headers.get('X-Fixture-Generated')).toBe('0')
    expect(await cached.text()).toBe(text)
  }
  expect(root('writer151', 'mixS').status).toBe(404)
  expect(root('writer150', 'stream').status).toBe(404)
  expect(root('writer150', 'posts100').status).toBe(404)
  expect(root('writer1', 'mixInvalid').status).toBe(404)
  // The first four archives contain 11,200 articles. Touch mixS to
  // protect it, then force an eviction with another large publication.
  expect(root('writer150', 'mixS').headers.get('X-Fixture-Generated')).toBe('0')
  expect(root('writer149', 'mixXL').status).toBe(200)
  expect(root('writer150', 'mixS').headers.get('X-Fixture-Generated')).toBe('0')
  expect(root('writer150', 'mixM').headers.get('X-Fixture-Generated')).toBe('1')
}, 20_000)

it('assigns the same size distribution to shared and independent installations', () => {
  const shared = mixedSites('shared10')
  const single = mixedSites('single10')
  expect(shared.map(s => s.size)).toEqual(single.map(s => s.size))
  expect(shared.reduce((n, s) => n + s.size, 0)).toBe(21000)
  expect(new Set(shared.map(s => s.installationId)).size).toBe(10)
  expect(new Set(single.map(s => s.installationId)).size).toBe(30)
  expect(mixedSites('steady50')).toEqual(mixedSites('shared50'))
  const hot = mixedSites('hot')
  expect(new Set(hot.map(s => s.installationId)).size).toBe(1)
  expect(new Set(hot.map(s => s.repoId)).size).toBe(9)
  expect(hot.reduce((n, s) => n + s.size, 0)).toBe(1800)
})
