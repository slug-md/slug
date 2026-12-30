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

it('recreates rich body files from the verified manifest and limits changes to an edit plus a new post', async () => {
  const {richPages} = await import('../staging/rich-pages')
  const base = 'https://writer1.example/posts100'
  const read = (file: string, edit = false) => richPages(new Request(base + '/' + file), edit)
  const original = parseCommunityRoot(await read(COMMUNITY_MANIFEST).json())
  const latest = parseCommunityRoot(await read(COMMUNITY_MANIFEST, true).json())
  if (original.version !== 1 || latest.version !== 1) throw Error('Expected a compact root')
  expect(latest.articles.length).toBe(101)
  expect(latest.articles.slice(1, 100)).toEqual(original.articles.slice(1))
  expect(latest.articles[0].bodyHash).not.toBe(original.articles[0].bodyHash)
  let images = 0
  for (const article of [...original.articles, latest.articles[0], latest.articles[100]]) {
    const response = read(communityArticlePath(article.bodyHash))
    const bytes = Buffer.from(await response.arrayBuffer())
    expect(Number(response.headers.get('X-Source-Bytes'))).toBe(bytes.byteLength)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(article.bodyHash)
    const body = JSON.parse(bytes.toString())
    expect(body.canonicalUrl).toBe(article.canonicalUrl)
    for (const image of body.images ?? []) {
      images++
      expect(body.html).toContain('src="' + image.url + '"')
      const png = richPages(new Request(image.url), false)
      expect(
        createHash('sha256')
          .update(new Uint8Array(await png.arrayBuffer()))
          .digest('hex'),
      ).toBe(image.hash)
    }
  }
  expect(images).toBe(102)
  expect(read('community/articles/missing.json').status).toBe(404)
  expect(richPages(new Request('https://example.com/community.json'), false).status).toBe(404)
})
