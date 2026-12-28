import {expect, it} from 'vitest'
import fixtures from '../fixtures/conformance-v1.json' with {type: 'json'}
import {parseCommunityManifest, parsePagesBaseUrl, serializeCommunityManifest, type CommunityManifest} from '../src'

const baseUrl = 'https://octo.github.io/journal'
const post = {
  canonicalUrl: baseUrl + '/posts/%2541',
  title: 'This is not A',
  description: 'A literal percent sign',
  publishedAt: '2025-03-05T00:00:00.000Z',
}
const site: CommunityManifest = {version: 1, owner: 'octo', repo: 'journal', baseUrl, articles: [post]}

it('serializes only public metadata, never arbitrary publication fields or author claims', () => {
  const manifest = {...site, ownerId: 123, articles: [{...post, html: 'secret text', author: 'admin'}]}
  expect(JSON.parse(serializeCommunityManifest(manifest))).toEqual(site)
  expect(parseCommunityManifest({...site, articles: []})).toEqual({...site, articles: []})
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
