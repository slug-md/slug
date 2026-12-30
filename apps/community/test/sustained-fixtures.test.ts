import {createHash} from 'node:crypto'
import {communityArticlePath, parseCommunityBody, parseCommunityManifest} from '@slug/contract'
import {expect, it, vi} from 'vitest'
import {richPages} from '../staging/rich-pages'
import {verifyFixture} from '../staging/verification'

const base = (id: number) => 'https://writer' + id + '.example/stream'

it('timestamps every simulated GitHub call and isolates the fifty publisher installations', async () => {
  const deny = vi.fn(() => {
    throw Error('Unexpected network request')
  })
  vi.stubGlobal('fetch', deny)
  try {
    const lookup = (id: number) =>
      verifyFixture(new Request('https://staging.example/auth/pages?owner=writer' + id + '&repo=stream'))
    const startedAt = Date.now()
    const responses = await Promise.all(Array.from({length: 50}, (_, i) => lookup(i + 1)))
    const finishedAt = Date.now()
    for (const [index, response] of responses.entries()) {
      const id = index + 1
      expect(await response.json()).toEqual({
        repo: 'stream',
        repoId: 90_000 + id,
        owner: 'writer' + id,
        ownerId: id,
        baseUrl: base(id),
      })
      expect(response.headers.get('X-GitHub-Gets')).toBe('3')
      expect(response.headers.get('X-GitHub-Tokens')).toBe('1')
      const times: number[] = JSON.parse(response.headers.get('X-GitHub-Times')!)
      expect(times).toHaveLength(4)
      expect(times.every(t => Number.isSafeInteger(t) && t >= startedAt && t <= finishedAt)).toBe(true)
    }
    const cached = await lookup(50)
    expect(cached.headers.get('X-GitHub-Tokens')).toBe('0')
    expect(JSON.parse(cached.headers.get('X-GitHub-Times')!)).toHaveLength(3)
    expect((await lookup(0)).status).toBe(404)
    expect((await lookup(51)).status).toBe(404)
    expect(deny).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('appends exactly 100 stable articles per round with publisher-specific URLs and hashes', async () => {
  const fetchFile = (id: number, round: number, file = 'community.json') =>
    richPages(new Request(base(id) + '/' + file), false, round)
  let previous: string[] = []
  for (let round = 1; round <= 5; round++) {
    const manifest = parseCommunityManifest(await fetchFile(50, round).json())
    expect(manifest).toMatchObject({owner: 'writer50', repo: 'stream', baseUrl: base(50)})
    const hashes = manifest.articles.map(article => article.bodyHash)
    expect(hashes).toHaveLength(round * 100)
    expect(new Set(hashes).size).toBe(hashes.length)
    expect(hashes.slice(0, previous.length)).toEqual(previous)
    const file = communityArticlePath(hashes[previous.length])
    const body = fetchFile(50, round, file)
    expect(body.headers.get('X-Fixture-Generated')).toBe('0')
    const text = await body.text()
    expect(createHash('sha256').update(text).digest('hex')).toEqual(hashes[previous.length])
    expect(parseCommunityBody(JSON.parse(text)).canonicalUrl).toBe(base(50) + '/posts/' + previous.length)
    expect(fetchFile(1, round, file).status).toBe(404)
    previous = hashes
  }
  for (const badRound of [0, 1.5, 6]) expect(fetchFile(1, badRound).status).toBe(404)
  for (const badId of [0, 51]) expect(fetchFile(badId, 1).status).toBe(404)
})
