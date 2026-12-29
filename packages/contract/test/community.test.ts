import {expect, it} from 'vitest'
import fixtures from '../fixtures/conformance-v1.json' with {type: 'json'}
import {
  COMMUNITY_MAX_ARTICLES,
  COMMUNITY_MAX_PARTS,
  COMMUNITY_PART_MAX_BYTES,
  readCommunityParts,
  communityArticlePath,
  communityManifestPartPath,
  communityTopics,
  parseCommunityBody,
  parseCommunityManifest,
  parseCommunityRoot,
  parsePagesBaseUrl,
  serializeCommunityBody,
  serializeCommunityManifest,
  serializeCommunityPublication,
  type CommunityBody,
  type CommunityManifest,
} from '../src'

const baseUrl = 'https://octo.github.io/journal'
const post = {
  canonicalUrl: baseUrl + '/posts/%2541',
  title: 'This is not A',
  bodyHash: 'ab'.repeat(32),
  topics: ['unicode'],
  description: 'A literal percent sign',
  publishedAt: '2025-03-05T00:00:00.000Z',
}
const site: CommunityManifest = {version: 1, owner: 'octo', repo: 'journal', baseUrl, articles: [post]}
const body: CommunityBody = {
  version: 1,
  canonicalUrl: post.canonicalUrl,
  html: '<h1>This is not A</h1><h2 id="cat">猫</h2>',
  lang: 'en',
  tags: ['Unicode'],
  readingTime: 1,
  modifiedAt: post.publishedAt,
  toc: [{id: 'cat', text: '猫', depth: 2}],
}

it('serializes only public metadata, never arbitrary publication fields or author claims', () => {
  const manifest = {...site, ownerId: 123, articles: [{...post, html: 'secret text', author: 'admin'}]}
  expect(JSON.parse(serializeCommunityManifest(manifest))).toEqual(site)
  expect(parseCommunityManifest({...site, articles: []})).toEqual({...site, articles: []})
})

it('indexes every eligible tag once, in publication order, without rewriting the body', () => {
  const tags = ['Two words', 'Travel', '猫', 'Field-Notes', 'TRAVEL', 'x'.repeat(31), 'A'.repeat(30), '123']
  const topics = communityTopics(tags)
  expect(topics).toEqual(['travel', 'field-notes', 'a'.repeat(30), '123'])
  const publication = {...site, articles: [{...post, topics}]}
  expect(parseCommunityManifest(JSON.parse(serializeCommunityManifest(publication)))).toEqual(publication)
  expect(parseCommunityBody(JSON.parse(serializeCommunityBody({...body, tags}))).tags).toEqual(tags)
  for (const invalid of [null, 'cats', [null], [''], [3], ['cat', 'cat'], ['Cat'], ['two words'], ['a'.repeat(31)]])
    expect(() => parseCommunityManifest({...site, articles: [{...post, topics: invalid}]})).toThrow(/topics/)
})

it('normalizes legacy version 1 single-topic entries without accepting ambiguous metadata', () => {
  const single = {...post, topics: undefined, topic: 'cats'}
  expect(parseCommunityManifest({...site, articles: [single]}).articles[0]).toEqual({...post, topics: ['cats']})
  expect(parseCommunityManifest({...site, articles: [{...single, topic: undefined}]}).articles[0]).toEqual({
    ...post,
    topics: [],
  })
  expect(() => parseCommunityManifest({...site, articles: [{...single, topic: 'invalid/topic'}]})).toThrow(/topics/)
  expect(() => parseCommunityManifest({...site, articles: [{...post, topic: 'cats'}]})).toThrow(/topics/)
})

it.each(fixtures.articleIdentityVectors)('preserves canonical URLs in both destinations for $name', vector => {
  const base = parsePagesBaseUrl(vector.baseUrl)
  if (!base.ok) throw new Error(base.error.message)
  const canonicalUrl = vector.expected.canonicalUrl
  const data = {
    ...site,
    baseUrl: base.value.baseUrl,
    commentsOrigin: 'https://comments.example',
    category: 'general',
    articles: [{...post, canonicalUrl, discussionUrl: canonicalUrl}],
  }
  expect(parseCommunityManifest(JSON.parse(serializeCommunityManifest(data)))).toEqual(data)
  const article = {...body, canonicalUrl}
  expect(parseCommunityBody(JSON.parse(serializeCommunityBody(article)))).toEqual(article)
})

it('derives the body path exclusively from a lowercase SHA-256 digest', () => {
  const {bodyHash} = post
  expect(() => parseCommunityManifest({...site, articles: [{...post, bodyHash: undefined}]})).toThrow(/body hash/)
  expect(communityArticlePath(bodyHash)).toBe('community/articles/' + bodyHash + '.json')
  for (const invalid of ['', '../a', bodyHash.slice(1), bodyHash.toUpperCase(), bodyHash + '/a']) {
    expect(() => communityArticlePath(invalid)).toThrow()
    expect(() => parseCommunityManifest({...site, articles: [{...post, bodyHash: invalid}]})).toThrow()
  }
})

it('accepts only unique canonical raster image URLs under this publication’s asset roots', () => {
  const hash = 'ce'.repeat(32)
  const global = baseUrl + '/assets/%E7%8C%AB%20100%25.JPG'
  const bundle = baseUrl + '/__slug_assets/posts/%2541/cover.avif'
  const images = [global, bundle].map(url => ({url, hash}))
  expect(parseCommunityBody(JSON.parse(serializeCommunityBody({...body, images})))).toEqual({...body, images})
  for (const url of [
    'https://other.example/journal/assets/image.png',
    'https://octo.github.io/other/assets/image.png',
    'https://octo.github.io/journal2/assets/image.png',
    baseUrl + '/posts/image.png',
    baseUrl + '/assets/../private.png',
    baseUrl + '/assets/%2e%2E/private.png',
    baseUrl + '/assets/%2Fescape.png',
    baseUrl + '/assets/unencoded space.png',
    baseUrl + '/assets/script.svg',
    global + '?q=.png',
    global + '#.png',
    global + '/',
  ]) {
    expect(() => parseCommunityBody({...body, images: [{url, hash}]})).toThrow()
  }
  for (const invalid of [{}, [null], [{url: global, hash: 'bad'}], [...images, images[0]]])
    expect(() => parseCommunityBody({...body, images: invalid})).toThrow()
})

it('emits only shared article fields, checks translation URLs and rejects malformed bodies', () => {
  const translation = {lang: 'fr', label: 'Français', canonicalUrl: baseUrl + '/posts/fr'}
  const article = {...body, translations: [translation]}
  const withExtraField = {...article, debug: true}
  expect(JSON.parse(serializeCommunityBody(withExtraField))).toEqual(article)
  for (const invalid of [
    {version: 2},
    {canonicalUrl: baseUrl + '/notes/other'},
    {canonicalUrl: baseUrl + '/posts/%41'},
    {lang: '<script>'},
    {tags: ['foo', null]},
    {toc: [{id: 'x', text: 'x', depth: 5}]},
    {readingTime: 1.2},
    {modifiedAt: '2025-02-30T00:00:00.000Z'},
    {translations: [{...translation, canonicalUrl: 'https://other.example/posts/fr'}]},
    {translations: [{...translation, canonicalUrl: 'https://octo.github.io/other/posts/fr'}]},
    {html: 42},
  ])
    expect(() => parseCommunityBody({...body, ...invalid})).toThrow()
  expect(() => serializeCommunityBody({...body, html: '猫'.repeat(1500000)})).toThrow(/4 MiB/)
})

it('rejects a bad site or any malformed entry instead of silently publishing a partial snapshot', () => {
  for (const invalid of [
    {version: 2},
    {owner: 'bad/account'},
    {repo: '..'},
    {repo: 'a/b'},
    {baseUrl: 'http://localhost'},
    {commentsOrigin: 'https://host.example/path'},
    {commentsOrigin: 'javascript:alert(1)'},
    {category: 'a&b'},
    {articles: {}},
    {articles: [post, post]},
  ])
    expect(() => parseCommunityManifest({...site, ...invalid})).toThrow()
  for (const invalid of [
    {canonicalUrl: 'https://other.example/posts/a'},
    {canonicalUrl: baseUrl + '/posts/../a'},
    {canonicalUrl: baseUrl + '/posts/%41'},
    {canonicalUrl: baseUrl + '/posts/a?mode=1'},
    {discussionUrl: 'https://other.example/posts/a'},
    {title: ''},
    {publishedAt: '2025-02-30T00:00:00.000Z'},
    {topic: '../topic'},
    {description: 42},
  ])
    expect(() =>
      parseCommunityManifest({...site, commentsOrigin: 'https://comments.example', articles: [{...post, ...invalid}]}),
    ).toThrow()
  expect(() => parseCommunityManifest({...site, articles: [{...post, discussionUrl: post.canonicalUrl}]})).toThrow()
  expect(() => serializeCommunityManifest({...site, articles: [{...post, description: '猫'.repeat(1500000)}]})).toThrow(
    /4 MiB/,
  )
})

it('keeps small archives and oversized individual records compatible with v1 without stray parts', () => {
  function unexpectedDigest(): never {
    throw new Error('Unexpected manifest part.')
  }
  const oversized = {...post, description: '猫'.repeat(400_000)}
  const manifest = {
    ...site,
    articles: [
      oversized,
      ...['a', 'b'].map(stem => ({
        ...post,
        canonicalUrl: baseUrl + '/posts/' + stem,
        title: 'x'.repeat(550_000),
      })),
    ],
  }
  const files: string[] = []
  for (const snapshot of [site, {...site, articles: []}, manifest]) {
    const json = serializeCommunityPublication(snapshot, unexpectedDigest, file => files.push(file))
    expect(json).toBe(serializeCommunityManifest(snapshot))
    expect(parseCommunityRoot(JSON.parse(json))).toEqual(snapshot)
  }
  expect(files).toEqual([])
  expect(() =>
    serializeCommunityPublication(
      {...site, articles: [{...post, description: '猫'.repeat(1_500_000)}]},
      unexpectedDigest,
    ),
  ).toThrow()
})

it('round-trips 10,000 posts with bounded UTF-8 parts and preserves full parts when prepending', async () => {
  const articles = Array.from({length: 10_000}, (_, i) => ({
    ...post,
    canonicalUrl: post.canonicalUrl + '-' + i,
    discussionUrl: post.canonicalUrl + '-' + i,
    description: '猫'.repeat(90),
  }))
  const publication = {...site, commentsOrigin: 'https://comments.example', category: 'general', articles}
  expect(() => serializeCommunityManifest(publication)).toThrow(/4 MiB/)
  // The contract delegates hashing to the publisher. Give equal content the same key across builds.
  const identifiers = new Map<string, string>()
  function digest(text: string): string {
    if (!identifiers.has(text)) identifiers.set(text, identifiers.size.toString(16).padStart(64, '0'))
    return identifiers.get(text)!
  }
  const files = new Map<string, string>()
  const json = serializeCommunityPublication(publication, digest, (file, body) => files.set(file, body))
  const root = parseCommunityRoot(JSON.parse(json))
  if (root.version !== 2) throw new Error('Missing Community index.')
  expect(root.parts.length).toBeGreaterThan(4)
  expect(root.parts).toHaveLength(files.size)
  const parts = root.parts.map(({hash, bytes, count}) => {
    const text = files.get('community/manifests/' + hash + '.json')!
    expect(digest(text)).toBe(hash)
    expect(new TextEncoder().encode(text)).toHaveLength(bytes)
    expect(bytes).toBeLessThanOrEqual(COMMUNITY_PART_MAX_BYTES)
    const rows = JSON.parse(text)
    expect(rows).toHaveLength(count)
    return rows
  })
  expect(await readCommunityParts(root, async () => parts.shift())).toEqual(publication)
  const next = serializeCommunityPublication({...publication, articles: [post, ...articles]}, digest)
  expect(JSON.parse(next).parts.slice(-root.parts.length + 1)).toEqual(root.parts.slice(1))
})

it('limits part references before fetching and validates the entire reassembled snapshot', async () => {
  expect(() => parseCommunityRoot({...site, articles: Array(COMMUNITY_MAX_ARTICLES + 1).fill(post)})).toThrow(
    /Too many/,
  )
  const first = {hash: post.bodyHash, bytes: 500, count: 1}
  const second = {...first, hash: 'cb'.repeat(32)}
  const index = {version: 2, owner: site.owner, repo: site.repo, baseUrl, parts: [first, second]} as const
  expect(communityManifestPartPath(first.hash)).toBe('community/manifests/' + first.hash + '.json')
  for (const hash of ['../part', first.hash.toUpperCase(), first.hash.slice(1), '']) {
    expect(() => communityManifestPartPath(hash)).toThrow()
    expect(() => parseCommunityRoot({...index, parts: [{...first, hash}]})).toThrow()
  }
  for (const invalid of [
    {parts: null},
    {parts: []},
    {parts: [first, first]},
    {articles: []},
    {owner: 'bad/account'},
    {
      parts: Array.from({length: COMMUNITY_MAX_PARTS + 1}, (_, i) => ({
        ...first,
        hash: i.toString(16).padStart(64, '0'),
      })),
    },
    {parts: [{...first, bytes: COMMUNITY_PART_MAX_BYTES, count: COMMUNITY_MAX_ARTICLES}, second]},
  ])
    expect(() => parseCommunityRoot({...index, ...invalid})).toThrow()
  for (const invalid of [
    {bytes: 0},
    {bytes: 0.5},
    {bytes: COMMUNITY_PART_MAX_BYTES + 1},
    {count: -1},
    {count: 0},
    {count: 1.5},
    {path: '../other.json'},
    {url: 'https://other.example'},
  ])
    expect(() => parseCommunityRoot({...index, parts: [{...first, ...invalid}]})).toThrow()
  const root = parseCommunityRoot(index)
  if (root.version !== 2) throw new Error('Missing Community index.')
  for (const parts of [
    [[post]],
    [[post], null],
    [[post], []],
    [[post], [post, post]],
    [[post], [post]],
    [[post], [{...post, canonicalUrl: 'https://other.example/posts/a'}]],
  ])
    await expect(readCommunityParts(root, async () => parts.shift())).rejects.toThrow()
})
