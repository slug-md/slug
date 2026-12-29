import {createHash} from 'node:crypto'
import {expect, it} from 'vitest'
import {
  COMMUNITY_MANIFEST,
  communityArticlePath,
  communityManifestPartPath,
  parseCommunityRoot,
  readCommunityParts,
} from '@slug/contract'
import {pages} from '../staging/pages'

it.each([100, 1000, 10000])(
  'serves both deployment snapshots of the %i-post fixture at their verified base',
  async size => {
    const base = 'https://writer2.example/posts' + size
    function read(path: string, edited = false) {
      return pages(new Request(base + '/' + path), edited)
    }
    async function file(path: string, hash: string) {
      const response = read(path)
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(createHash('sha256').update(text).digest('hex')).toBe(hash)
      return JSON.parse(text)
    }
    async function snapshot(edited: boolean) {
      const response = read(COMMUNITY_MANIFEST, edited)
      expect(response.headers.get('X-Fixture-Generated')).toBe(edited ? '0' : '1')
      const root = parseCommunityRoot(await response.json())
      expect(root.version).toBe(size === 10000 ? 2 : 1)
      expect(root.baseUrl).toBe(base)
      const manifest =
        root.version === 1
          ? root
          : await readCommunityParts(root, part => file(communityManifestPartPath(part.hash), part.hash))
      expect(manifest.articles).toHaveLength(size + Number(edited))
      return manifest.articles
    }
    const original = await snapshot(false)
    const edited = await snapshot(true)
    expect(edited[0].bodyHash).not.toBe(original[0].bodyHash)
    expect(edited[1]).toEqual(original[1])
    expect(edited[size].canonicalUrl).toBe(base + '/posts/' + size)
    for (const {bodyHash, canonicalUrl} of [original[0], edited[0], edited[size]]) {
      expect((await file(communityArticlePath(bodyHash), bodyHash)).canonicalUrl).toBe(canonicalUrl)
    }
  },
)

it('keeps staging hosts separate and rejects unconfigured sites and files', async () => {
  const base = 'https://writer1.example/posts100'
  const root = parseCommunityRoot(await pages(new Request(base + '/community.json'), false).json())
  expect(root.baseUrl).toBe(base)
  for (const url of [
    'https://writer3.example/posts100/community.json',
    'https://writer1.example/posts100000/community.json',
    'https://writer1.example.other/posts100/community.json',
    base + '/missing.json',
    base + '/community.json?other',
  ])
    expect(pages(new Request(url), false).status).toBe(404)
})
