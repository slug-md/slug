import {MANIFEST_MAX_BYTES, serializeCommunityManifest, type CommunityManifest} from '@slug/contract'
import {afterAll, beforeAll, beforeEach, expect, it, vi} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import type {Env} from '../worker'
import {listBlogs, manageBlogs, refreshDue} from '../worker/blogs'
import {feed} from '../worker/forum'
import {profile} from '../worker/profiles'
import {migrate} from './database'

const origin = 'https://community.example'
const viewer = {id: 12, login: 'writer'}
const site = {repoId: 37, ownerId: viewer.id, owner: 'Writer', repo: 'Journal', baseUrl: 'https://blog.example/100%25'}
const {repoId, owner, repo, baseUrl} = site
const article = {
  canonicalUrl: baseUrl + '/posts/%E7%8C%AB%20100%25',
  title: '猫 100%',
  description: 'A post',
  publishedAt: '2025-02-01T00:00:00.000Z',
}
const discussionUrl = baseUrl + '/posts/%2541'
const manifest: CommunityManifest = {
  version: 1,
  owner,
  repo,
  baseUrl,
  commentsOrigin: 'https://comments.example',
  category: 'notes',
  articles: [
    {...article, discussionUrl, topic: 'cats'},
    {...article, canonicalUrl: baseUrl + '/posts/plain', publishedAt: '2024-01-01T00:00:00.000Z'},
    {...article, canonicalUrl: baseUrl + '/posts/future', publishedAt: '2999-01-01T00:00:00.000Z'},
  ],
}

const verify = vi.fn<Env['COMMENTS']['fetch']>()
const pages = vi.fn<NonNullable<Env['PAGES']>['fetch']>()
let env: Env
let dispose: () => Promise<void>
beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, 'DB'>>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  dispose = proxy.dispose
  env = {DB: proxy.env.DB, COMMENTS: {fetch: verify}, PAGES: {fetch: pages}, ASSETS: {fetch: vi.fn()}}
  await migrate(env.DB)
})
afterAll(async () => dispose?.())
beforeEach(async () => {
  const {DB} = env
  await DB.batch([DB.prepare('DELETE FROM blog_articles'), DB.prepare('DELETE FROM blog_sources')])
  verify.mockReset().mockImplementation(async () => Response.json(site))
  pages.mockReset().mockImplementation(async () => new Response(serializeCommunityManifest(manifest)))
})

const connect = () => manageBlogs(env, origin, viewer, {action: 'connect', repo: 'journal'})
const sync = () => manageBlogs(env, origin, viewer, {action: 'sync', repoId})
const articles = async () => (await feed(env.DB, new URLSearchParams({kind: 'article'}), null)).items
const blogs = () => listBlogs(env.DB, viewer)
const due = () => env.DB.prepare('UPDATE blog_sources SET next_check=0').run()

it('indexes the verified Pages manifest and preserves the shared Comments identity exactly once encoded', async () => {
  await connect()
  const [verification] = verify.mock.calls[0]
  expect(verification.url).toBe(origin + '/auth/pages?owner=writer&repo=journal')
  const [request] = pages.mock.calls[0]
  expect(request.url).toBe(baseUrl + '/community.json')
  expect(request.redirect).toBe('manual')
  expect(Object.fromEntries(request.headers)).toEqual({accept: 'application/json'})
  expect(await blogs()).toEqual([{repoId, repo, baseUrl, articles: 2, syncedAt: expect.any(Number)}])
  const threadUrl =
    'https://comments.example/thread/?owner=Writer&repo=Journal&article=' +
    encodeURIComponent(discussionUrl) +
    '&category=notes'
  const rows = await articles()
  expect(rows).toMatchObject([
    {
      kind: 'article',
      author: {id: viewer.id, login: owner},
      canonicalUrl: article.canonicalUrl,
      threadUrl,
      createdAt: Date.parse(article.publishedAt),
      title: article.title,
      excerpt: article.description,
      topic: 'cats',
    },
    {canonicalUrl: baseUrl + '/posts/plain'},
  ])
  expect(rows[1]).not.toHaveProperty('threadUrl')
  expect(await profile(env.DB, viewer.id, null, null)).toMatchObject({articleCount: 2, items: [{threadUrl}, {}]})
})

it('updates metadata in place and removes stale entries and thread links when comments are turned off', async () => {
  await connect()
  const [{id}] = await articles()
  pages.mockImplementation(async () =>
    Response.json({
      version: 1,
      owner,
      repo,
      baseUrl,
      articles: [{...article, title: 'Updated', description: 'New text'}],
    }),
  )
  await sync()
  await sync()
  const rows = await articles()
  expect(rows).toMatchObject([{id, title: 'Updated', excerpt: 'New text', topic: null}])
  expect(rows[0]).not.toHaveProperty('threadUrl')
  await expect(connect()).rejects.toMatchObject({status: 409})
  expect(await articles()).toEqual(rows)
})

it('skips unchanged article writes but picks up scheduled posts even without a new deployment', async () => {
  const revisions = async () => {
    const {results} = await env.DB.prepare('SELECT revision FROM blog_articles ORDER BY id').all()
    return results
  }
  await connect()
  const before = await revisions()
  expect(before).toHaveLength(2)
  await due()
  await refreshDue(env)
  expect(await revisions()).toEqual(before)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2999-01-01T00:00:00.000Z'))
  try {
    await refreshDue(env)
  } finally {
    clock.mockRestore()
  }
  const rows = await articles()
  expect(rows).toHaveLength(3)
  expect(rows[0]).toMatchObject({canonicalUrl: baseUrl + '/posts/future'})
})

it('requires repository ownership and limits management to the account that connected it', async () => {
  verify.mockResolvedValueOnce(Response.json({...site, ownerId: 99}))
  await expect(connect()).rejects.toMatchObject({status: 422})
  expect(pages).not.toHaveBeenCalled()
  await connect()
  const other = {...viewer, id: 99}
  expect(await listBlogs(env.DB, other)).toEqual([])
  for (const action of ['sync', 'disconnect'])
    await expect(manageBlogs(env, origin, other, {action, repoId})).rejects.toMatchObject({status: 404})
  expect(await articles()).toHaveLength(2)
  await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId})
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

it('keeps the last complete index after GitHub, network, parsing and manifest identity failures', async () => {
  await connect()
  const before = await articles()
  for (const response of [
    new Response(null, {status: 404}), // An older Comments Worker lacks the lookup route.
    new Response(null, {status: 429}),
    Response.json({...site, ownerId: 0}),
  ]) {
    verify.mockResolvedValueOnce(response)
    await expect(sync()).rejects.toMatchObject({status: 503})
    expect(await articles()).toEqual(before)
  }
  expect(pages).toHaveBeenCalledTimes(1)
  for (const response of [
    Response.redirect('https://attacker.example/'),
    new Response(null, {status: 503}),
    new Response('{'),
    new Response(Uint8Array.of(0xff)),
    new Response('a'.repeat(MANIFEST_MAX_BYTES + 1)),
    Response.json({...manifest, repo: 'different'}),
    Response.json({...manifest, owner: 'another'}),
    Response.json({...manifest, baseUrl: 'https://another.example', articles: []}),
    Response.json({...manifest, articles: [article, {...article, canonicalUrl: 'https://other.example/posts/bad'}]}),
  ]) {
    pages.mockResolvedValueOnce(response)
    await expect(sync()).rejects.toMatchObject({status: response.ok ? 422 : 503})
    expect(await articles()).toEqual(before)
  }
})

it('removes a blog after an explicit report of ineligibility from the GitHub lookup', async () => {
  await connect()
  verify.mockResolvedValueOnce(new Response(null, {status: 422}))
  await sync()
  expect(pages).toHaveBeenCalledTimes(1)
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

it('disconnects a replaced repository before reading its manifest', async () => {
  await connect()
  verify.mockResolvedValueOnce(Response.json({...site, repoId: repoId + 1}))
  await sync()
  expect(pages).toHaveBeenCalledTimes(1)
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

it('refreshes due blogs only and removes their index after the published opt-in disappears', async () => {
  await connect()
  await refreshDue(env)
  expect(pages).toHaveBeenCalledTimes(1)
  await due()
  pages.mockResolvedValueOnce(Response.json({...manifest, articles: [{...article, title: 'Scheduled update'}]}))
  await refreshDue(env)
  expect(await articles()).toMatchObject([{title: 'Scheduled update'}])
  await due()
  pages.mockResolvedValueOnce(new Response(null, {status: 404}))
  await refreshDue(env)
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

it.each(['sync', 'disconnect'])('rejects an older in-flight refresh after a newer %s', async action => {
  await connect()
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<Response>()
  pages.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const stale = sync()
  await started.promise
  await manageBlogs(env, origin, viewer, {action, repoId})
  const before = await articles()
  pending.resolve(Response.json({...manifest, articles: []}))
  await expect(stale).rejects.toMatchObject({status: 409})
  expect(await articles()).toEqual(before)
  expect(await blogs()).toHaveLength(action === 'sync' ? 1 : 0)
})
