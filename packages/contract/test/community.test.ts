import {expect, it} from 'vitest'
import fixtures from '../fixtures/conformance-v1.json' with {type: 'json'}
import {
  communityArticlePath,
  communityTopics,
  parseCommunityBody,
  parseCommunityManifest,
  parsePagesBaseUrl,
  serializeCommunityBody,
  serializeCommunityManifest,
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
