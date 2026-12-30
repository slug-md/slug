import {createHash} from 'node:crypto'
import type {GetServerSidePropsContext} from 'next'
import {
  communityArticlePath,
  communityManifestPartPath,
  communityTopics,
  MANIFEST_MAX_BYTES,
  serializeCommunityBody,
  serializeCommunityManifest,
  type CommunityArticle,
  type CommunityBody,
  type CommunityManifest,
} from '@slug/contract'
import {afterAll, beforeAll, beforeEach, expect, it, vi} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {articleUrl} from '../src/urls'
import type {Env} from '../worker'
import {articleImage} from '../worker/article-image'
import {getStoredBody} from '../worker/article-store'
import {consumeImports, listBlogs, manageBlogs, refreshDue} from '../worker/blogs'
import {notifyDeployment} from '../worker/deployments'
import {setFollowing} from '../worker/follows'
import {feed} from '../worker/forum'
import {profile} from '../worker/profiles'
import {collectArticles} from '../worker/publication'
import {readArticle} from '../worker/reader'
import {reading, rendering} from '../worker/render'
import {migrate} from './database'
import {deploymentIssuer} from './deployment-issuer'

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

const verify = vi.fn<Env['COMMENTS']['fetch']>()
const pages = vi.fn<NonNullable<Env['PAGES']>['fetch']>()
type TestEnv = Env & Required<Pick<Env, 'ARTICLES'>>
let env: TestEnv
let dispose: () => Promise<void>
beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<TestEnv, 'DB' | 'ARTICLES'>>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  dispose = proxy.dispose
  env = {
    DB: proxy.env.DB,
    ARTICLES: proxy.env.ARTICLES,
    COMMENTS: {fetch: verify},
    PAGES: {fetch: pages},
    ASSETS: {fetch: vi.fn()},
  }
  await migrate(env.DB)
})
afterAll(async () => dispose?.())
beforeEach(async () => {
  const {DB} = env
  await DB.batch([
    DB.prepare('DELETE FROM author_follows'),
    DB.prepare('DELETE FROM blog_articles'),
    DB.prepare('DELETE FROM blog_sources'),
    DB.prepare('DELETE FROM article_cleanup'),
  ])
  const keys = await storedKeys()
  if (keys.length) await env.ARTICLES.delete(keys)
  verify.mockReset().mockImplementation(async () => Response.json(site))
  pages.mockReset()
  publish(files, manifest.commentsOrigin)
})

const connect = () => manageBlogs(env, origin, viewer, {action: 'connect', repo: 'journal'})
const sync = () => manageBlogs(env, origin, viewer, {action: 'sync', repoId})
const articles = async () => (await feed(env.DB, new URLSearchParams({kind: 'article'}), null)).items
const blogs = () => listBlogs(env.DB, viewer)
const due = () => env.DB.prepare('UPDATE blog_sources SET next_check=0').run()
const storedKeys = async () => (await env.ARTICLES.list()).objects.map(object => object.key)
const bodyRefs = async () =>
  (
    await env.DB.prepare('SELECT id, body_key FROM blog_articles WHERE body_key IS NOT NULL ORDER BY rowid').all<{
      id: string
      body_key: string
    }>()
  ).results
const read = (id: string, commentsOrigin?: string) => readArticle(env.DB, env.ARTICLES, id, origin, commentsOrigin)

const body: CommunityBody = {
  version: 1,
  canonicalUrl: article.canonicalUrl,
  lang: 'ja',
  html: '<h1>猫</h1><h2 id="map">Map</h2><img src="../city.png" onerror="bad()"><script>bad()</script>',
  tags: ['cats', 'travel'],
  toc: [{id: 'map', depth: 2, text: 'Map'}],
  readingTime: 4,
  modifiedAt: article.publishedAt,
}

function published(post = body, content = serializeCommunityBody(post)) {
  const bodyHash = createHash('sha256').update(content).digest('hex')
  const entry: CommunityArticle = {
    ...article,
    canonicalUrl: post.canonicalUrl,
    topics: communityTopics(post.tags),
    discussionUrl,
    bodyHash,
  }
  return {entry, url: baseUrl + '/' + communityArticlePath(bodyHash), content}
}

function standalone(stem: string, publishedAt: string) {
  const file = published({...body, tags: [], canonicalUrl: baseUrl + '/posts/' + stem, modifiedAt: publishedAt})
  file.entry.publishedAt = publishedAt
  delete file.entry.discussionUrl
  return file
}

const first = published()
const files = [first, standalone('plain', '2024-01-01T00:00:00.000Z'), standalone('future', '2999-01-01T00:00:00.000Z')]
const manifest: CommunityManifest = {
  version: 1,
  owner,
  repo,
  baseUrl,
  commentsOrigin: 'https://comments.example',
  category: 'notes',
  articles: files.map(file => file.entry),
}

function publish(files: ReturnType<typeof published>[], commentsOrigin = origin) {
  const index = serializeCommunityManifest({...manifest, commentsOrigin, articles: files.map(file => file.entry)})
  pages.mockImplementation(async request => {
    if (request.url === baseUrl + '/community.json') return new Response(index)
    const file = files.find(item => item.url === request.url)
    return file ? new Response(file.content) : new Response(null, {status: 404})
  })
}

it('indexes the verified Pages manifest and preserves the shared Comments identity exactly once encoded', async () => {
  await connect()
  const [verification] = verify.mock.calls[0]
  expect(verification.url).toBe(origin + '/auth/pages?owner=writer&repo=journal')
  const [request] = pages.mock.calls[0]
  expect(request.url).toBe(baseUrl + '/community.json')
  expect(request.redirect).toBe('manual')
  expect(Object.fromEntries(request.headers)).toEqual({accept: 'application/json'})
  expect(pages.mock.calls.slice(1).map(([request]) => request.url)).toEqual([first.url, files[1].url])
  expect(await storedKeys()).toHaveLength(2)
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
      topics: ['cats', 'travel'],
    },
    {canonicalUrl: baseUrl + '/posts/plain'},
  ])
  expect(rows[1]).not.toHaveProperty('threadUrl')
  expect(await profile(env.DB, viewer.id, null, null)).toMatchObject({articleCount: 2, items: [{threadUrl}, {}]})
})

it('replaces all indexed topics on a metadata edit even if the body and first topic stay unchanged', async () => {
  await connect()
  const [{id}] = await articles()
  const indexed = async () =>
    (await env.DB.prepare('SELECT article_id AS id, topic, position FROM blog_article_topics ORDER BY position').all())
      .results
  expect(await indexed()).toEqual([
    {id, topic: 'cats', position: 0},
    {id, topic: 'travel', position: 1},
  ])
  pages.mockClear()
  publish([{...first, entry: {...first.entry, topics: ['cats', 'parks', 'dogs']}}])
  await sync()
  expect(pages).toHaveBeenCalledTimes(1)
  expect((await read(id)).article.topics).toEqual(['cats', 'parks', 'dogs'])
  expect(await indexed()).toEqual([
    {id, topic: 'cats', position: 0},
    {id, topic: 'parks', position: 1},
    {id, topic: 'dogs', position: 2},
  ])
  publish([{...first, entry: {...first.entry, topics: ['dogs', 'cats']}}])
  await sync()
  expect(await indexed()).toEqual([
    {id, topic: 'dogs', position: 0},
    {id, topic: 'cats', position: 1},
  ])
  publish([{...first, entry: {...first.entry, topics: []}}])
  await sync()
  expect(await indexed()).toEqual([])
})

it('shares follows across the article reader and feed, including after a blog reconnects', async () => {
  await connect()
  const reader = {id: 13, login: 'reader'}
  const [{id, title}] = await articles()
  const url = new URL(articleUrl(id, title), origin)
  const params: GetServerSidePropsContext['params'] = {id}
  const load = (account: typeof reader | null) =>
    rendering.run(
      {db: env.DB, articles: env.ARTICLES, url, session: {viewer: account, moderator: false, demo: false}},
      () => reading({params, res: {statusCode: 200}} as GetServerSidePropsContext),
    )
  const following = async () => (await feed(env.DB, new URLSearchParams({scope: 'following'}), reader)).items
  expect(await load(reader)).toMatchObject({props: {following: false}})
  await setFollowing(env.DB, reader, {authorId: viewer.id, following: true})
  expect(await load(reader)).toMatchObject({props: {following: true}})
  expect(await load(viewer)).toMatchObject({props: {following: null}})
  expect(await load(null)).toMatchObject({props: {following: null}})
  expect(await following()).toEqual(await articles())
  await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId})
  expect(await following()).toEqual([])
  await connect()
  expect(await following()).toMatchObject([
    {kind: 'article', readable: true},
    {kind: 'article', readable: true},
  ])
})

it('updates metadata in place and removes stale entries and thread links when comments are turned off', async () => {
  await connect()
  const [{id}] = await articles()
  publish([
    {
      ...first,
      entry: {...article, topics: [], bodyHash: first.entry.bodyHash, title: 'Updated', description: 'New text'},
    },
  ])
  await sync()
  await sync()
  const rows = await articles()
  expect(rows).toMatchObject([{id, title: 'Updated', excerpt: 'New text', topic: null, readable: true}])
  expect(rows[0]).not.toHaveProperty('threadUrl')
  expect((await read(id)).inline).toBe(false)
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
  expect(rows[0]).toMatchObject({canonicalUrl: baseUrl + '/posts/future', readable: true})
  expect(await storedKeys()).toHaveLength(3)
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
  pages.mockClear()
  const before = await articles()
  for (const response of [
    new Response(null, {status: 404}), // An older Comments Worker lacks the lookup route.
    Response.json({...site, ownerId: 0}),
  ]) {
    verify.mockResolvedValueOnce(response)
    await expect(sync()).rejects.toMatchObject({status: 503})
    expect(await articles()).toEqual(before)
  }
  expect(pages).not.toHaveBeenCalled()
  for (const response of [
    Response.redirect('https://attacker.example/'),
    new Response(null, {status: 503}),
    new Response('{'),
    new Response(Uint8Array.of(0xff)),
    new Response('a'.repeat(MANIFEST_MAX_BYTES + 1)),
    Response.json({...manifest, repo: 'different'}),
    Response.json({...manifest, owner: 'another'}),
    Response.json({...manifest, baseUrl: 'https://another.example', articles: []}),
    Response.json({...manifest, articles: [{...first.entry, topics: ['cats', '../travel']}]}),
    Response.json({
      ...manifest,
      articles: [first.entry, {...first.entry, canonicalUrl: 'https://other.example/posts/bad'}],
    }),
  ]) {
    pages.mockResolvedValueOnce(response)
    await expect(sync()).rejects.toMatchObject({status: response.ok ? 422 : 503})
    expect(await articles()).toEqual(before)
  }
})

it('removes a blog after an explicit report of ineligibility from the GitHub lookup', async () => {
  await connect()
  pages.mockClear()
  verify.mockResolvedValueOnce(new Response(null, {status: 422}))
  await sync()
  expect(pages).not.toHaveBeenCalled()
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

it('disconnects a replaced repository before reading its manifest', async () => {
  await connect()
  pages.mockClear()
  verify.mockResolvedValueOnce(Response.json({...site, repoId: repoId + 1}))
  await sync()
  expect(pages).not.toHaveBeenCalled()
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

it('refreshes due blogs only and removes their index after the published opt-in disappears', async () => {
  await connect()
  pages.mockClear()
  await refreshDue(env)
  expect(pages).not.toHaveBeenCalled()
  await due()
  pages.mockResolvedValueOnce(Response.json({...manifest, articles: [{...first.entry, title: 'Scheduled update'}]}))
  await refreshDue(env)
  expect(await articles()).toMatchObject([{title: 'Scheduled update'}])
  await due()
  pages.mockResolvedValueOnce(new Response(null, {status: 404}))
  await refreshDue(env)
  expect(await blogs()).toEqual([])
  expect(await articles()).toEqual([])
})

const schedule = () =>
  env.DB.prepare('SELECT next_check, lease_until, failures FROM blog_sources WHERE repo_id=?').bind(repoId).first()

function importWorker() {
  const send = vi.fn<NonNullable<Env['IMPORTS']>['send']>()
  const worker = {...env, IMPORTS: {send}}
  return {worker, send}
}

function queuedBlog(count = 20) {
  const {worker, send} = importWorker()
  const posts = Array.from({length: count}, (_, i) => standalone('queued-' + i, article.publishedAt))
  publish(posts)
  const connect = () => manageBlogs(worker, origin, viewer, {action: 'connect', repo})
  return {worker, posts, send, connect}
}

async function queuedPublishers(ownerIds: number[]) {
  const {worker, send} = importWorker()
  const sites = new Map<string, typeof site>()
  const content = new Map<string, string>()
  verify.mockImplementation(async request => {
    const repo = new URL(request.url).searchParams.get('repo')
    return Response.json(sites.get(repo ?? ''))
  })
  pages.mockImplementation(async request => new Response(content.get(request.url)))
  for (const [index, ownerId] of ownerIds.entries()) {
    const owner = 'writer' + ownerId
    const repo = 'blog' + (index + 1)
    const baseUrl = 'https://' + owner + '.example/' + repo
    sites.set(repo, {repoId: index + 1, ownerId, owner, repo, baseUrl})
    // Each connection copies eight bodies, leaving one for a queued claim.
    const articles = Array.from({length: 9}, (_, i) => {
      const file = published({...body, canonicalUrl: baseUrl + '/posts/' + i})
      delete file.entry.discussionUrl
      content.set(baseUrl + '/' + communityArticlePath(file.entry.bodyHash), file.content)
      return file.entry
    })
    content.set(baseUrl + '/community.json', serializeCommunityManifest({version: 1, owner, repo, baseUrl, articles}))
    await manageBlogs(worker, origin, {id: ownerId, login: owner}, {action: 'connect', repo})
  }
  verify.mockClear()
  const owners = () => verify.mock.calls.map(([request]) => new URL(request.url).searchParams.get('owner'))
  return {worker, jobs: send.mock.calls.map(([job]) => job), owners}
}

const message = (body: unknown) => ({body, ack: vi.fn(), retry: vi.fn()})

it('serves the oldest pending publishers first, breaking ties by repository ID regardless of delivery order', async () => {
  const {worker, jobs, owners} = await queuedPublishers([1, 2, 3])
  await env.DB.prepare('UPDATE blog_sources SET next_check=CASE WHEN repo_id=1 THEN 2 ELSE 1 END').run()
  for (const job of jobs) {
    const delivery = message(job)
    await consumeImports([delivery], worker)
    expect(delivery.ack).toHaveBeenCalledTimes(1)
    expect(delivery.retry).not.toHaveBeenCalled()
  }
  expect(owners()).toEqual(['writer2', 'writer3', 'writer1'])
  expect(await bodyRefs()).toHaveLength(27)
})

it('claims distinct publishers atomically when four consumers receive the same wakeup', async () => {
  const {worker, jobs, owners} = await queuedPublishers([1, 2, 3, 4])
  await due()
  const deliveries = jobs.map(() => message(jobs[3]))
  await Promise.all(deliveries.map(delivery => consumeImports([delivery], worker)))
  expect(owners().sort()).toEqual(['writer1', 'writer2', 'writer3', 'writer4'])
  expect(await bodyRefs()).toHaveLength(36)
  for (const delivery of deliveries) expect(delivery.ack).toHaveBeenCalledTimes(1)
})

it('reserves one verification slot per owner across simultaneous consumers and retries the remaining work', async () => {
  const {worker, jobs, owners} = await queuedPublishers([1, 1, 2])
  await due()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const deliveries = jobs.map(message)
    await Promise.all(deliveries.map(delivery => consumeImports([delivery], worker)))
    expect(owners().sort()).toEqual(['writer1', 'writer2'])
    const delayed = deliveries.filter(delivery => delivery.retry.mock.calls.length)
    expect(delayed).toHaveLength(1)
    expect(delayed[0].retry).toHaveBeenCalledWith({delaySeconds: 6})
    expect(delayed[0].ack).not.toHaveBeenCalled()
    clock.mockReturnValue(now + 6_000)
    await consumeImports([message(delayed[0].body)], worker)
    expect(owners().sort()).toEqual(['writer1', 'writer1', 'writer2'])
    expect(await bodyRefs()).toHaveLength(27)
  } finally {
    clock.mockRestore()
  }
})

it('skips ineligible publishers and leaves expired leases, failures and scheduled checks for cron', async () => {
  const {worker, jobs, owners} = await queuedPublishers([1, 2, 3, 4, 5, 6, 7, 8])
  const {DB} = env
  const later = Date.now() + 60_000
  await due()
  await DB.batch([
    DB.prepare('UPDATE blog_sources SET lease_until=? WHERE repo_id=1').bind(later),
    DB.prepare('UPDATE blog_sources SET lease_until=1 WHERE repo_id=2'),
    DB.prepare('UPDATE blog_sources SET failures=1 WHERE repo_id=3'),
    DB.prepare('UPDATE blog_sources SET retry_after=? WHERE repo_id=4').bind(later),
    DB.prepare('UPDATE blog_sources SET next_check=? WHERE repo_id=5').bind(later),
    DB.prepare('UPDATE blog_articles SET body_hash=NULL WHERE source_repo_id=6 AND body_key IS NULL'),
    DB.prepare('UPDATE blog_sources SET queue_checked_at=? WHERE repo_id=7').bind(Date.now()),
  ])
  await consumeImports([message(jobs[0])], worker)
  expect(owners()).toEqual(['writer8'])
  await refreshDue(worker)
  expect(owners().sort()).toEqual(['writer2', 'writer3', 'writer6', 'writer8'])
})

it('claims a queued revision once across duplicate deliveries and a competing cron tick', async () => {
  const {worker, posts, send, connect} = queuedBlog()
  await connect()
  expect(await bodyRefs()).toHaveLength(8)
  const revision = await env.DB.prepare('SELECT revision FROM blog_sources').first('revision')
  expect(send.mock.calls[0][0]).toEqual({repoId, revision})
  const job = message(send.mock.calls[0][0])
  const duplicate = message(job.body)
  await due()
  await Promise.all([consumeImports([job], worker), consumeImports([duplicate], worker), refreshDue(worker)])
  for (const delivery of [job, duplicate]) {
    expect(delivery.ack).toHaveBeenCalledTimes(1)
    expect(delivery.retry).not.toHaveBeenCalled()
  }
  expect(await bodyRefs()).toHaveLength(posts.length)
  for (const file of posts) expect(pages.mock.calls.filter(([request]) => request.url === file.url)).toHaveLength(1)
  expect(verify).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledTimes(1)
})

it('rejects malformed messages and lets a superseded wakeup finish only the current revision', async () => {
  const {worker, posts, send, connect} = queuedBlog()
  await connect()
  const original = send.mock.calls[0][0]
  publish([...posts, standalone('added', article.publishedAt)])
  await manageBlogs(worker, origin, viewer, {action: 'sync', repoId})
  expect(send).toHaveBeenCalledTimes(2)
  const current = send.mock.calls[1][0]
  expect(current.revision).not.toBe(original.revision)
  verify.mockClear()
  const ignored = [null, {repoId}, {repoId, revision: 'bad'}].map(message)
  await consumeImports(ignored, worker)
  for (const delivery of ignored) expect(delivery.ack).toHaveBeenCalledTimes(1)
  expect(verify).not.toHaveBeenCalled()
  const superseded = message(original)
  await consumeImports([superseded], worker)
  expect(superseded.ack).toHaveBeenCalledTimes(1)
  expect(await bodyRefs()).toHaveLength(posts.length + 1)
  expect(send).toHaveBeenCalledTimes(2)
  await due()
  const completed = message(current)
  await consumeImports([completed], worker)
  expect(completed.ack).toHaveBeenCalledTimes(1)
  expect(completed.retry).not.toHaveBeenCalled()
  expect(verify).toHaveBeenCalledTimes(1)
  await manageBlogs(worker, origin, viewer, {action: 'disconnect', repoId})
  await consumeImports([message(current)], worker)
  expect(verify).toHaveBeenCalledTimes(1)
  expect(await blogs()).toEqual([])
})

it('paces a full 1,024-copy continuation and stops sending once the last body is readable', async () => {
  const {worker, posts, send, connect} = queuedBlog(1033)
  await connect()
  expect(send.mock.calls[0][1]).toMatchObject({delaySeconds: 0})
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    await consumeImports([message(send.mock.calls[0][0])], worker)
    expect(await bodyRefs()).toHaveLength(1032)
    const [last, options] = send.mock.calls[1]
    expect(options).toMatchObject({delaySeconds: 6})
    clock.mockReturnValue(now + 5_999)
    const early = message(last)
    await consumeImports([early], worker)
    await refreshDue(worker)
    expect(early.retry).toHaveBeenCalledTimes(1)
    expect(verify).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(now + 6_000)
    await consumeImports([message(last)], worker)
    expect(await bodyRefs()).toHaveLength(posts.length)
    expect(verify).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
  }
}, 20_000)

it('recovers an unpublished queue message via cron and resumes queued work from the winning revision', async () => {
  const {worker, posts, send, connect} = queuedBlog()
  send.mockRejectedValueOnce(new Error('Queue unavailable'))
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await connect()
  } finally {
    log.mockRestore()
  }
  expect(await bodyRefs()).toHaveLength(8)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  try {
    publish([...posts, standalone('new', article.publishedAt)])
    await refreshDue(worker)
    expect(await bodyRefs()).toHaveLength(16)
    expect(send).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(Date.now() + 60_000)
    await consumeImports([message(send.mock.calls[1][0])], worker)
    expect(await bodyRefs()).toHaveLength(posts.length + 1)
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
  }
})

async function addSiblingSource(checkedAt = 0) {
  const revision = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO blog_sources(repo_id,author_id,author_login,repo,base_url,community_origin,revision,manifest_hash,
                              synced_at,next_check,queue_checked_at)
     SELECT repo_id+1, author_id, author_login, 'another', base_url||'/another', community_origin, ?, manifest_hash,
            synced_at, next_check, ? FROM blog_sources WHERE repo_id=?`,
  )
    .bind(revision, checkedAt, repoId)
    .run()
  return {repoId: repoId + 1, revision}
}

it('spaces queue and cron verification across repositories owned by the same GitHub user', async () => {
  const {worker, posts, send, connect} = queuedBlog()
  await connect()
  const job = message(send.mock.calls[0][0])
  const now = Date.now()
  await addSiblingSource(now)
  verify.mockClear()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    await consumeImports([job], worker)
    expect(job.retry).toHaveBeenCalledWith({delaySeconds: 6})
    expect(job.ack).not.toHaveBeenCalled()
    await refreshDue(worker)
    expect(verify).not.toHaveBeenCalled()
    expect(await schedule()).toMatchObject({lease_until: 0, failures: 0})
    clock.mockReturnValue(now + 6_000)
    const retry = message(job.body)
    await consumeImports([retry], worker)
    expect(retry.ack).toHaveBeenCalledTimes(1)
    expect(verify).toHaveBeenCalledTimes(1)
    expect(await bodyRefs()).toHaveLength(posts.length)
  } finally {
    clock.mockRestore()
  }
})

it('applies a GitHub 429 to sibling imports, manual syncs and new connections by the same owner', async () => {
  const {worker, connect} = queuedBlog()
  await connect()
  const sibling = await addSiblingSource()
  verify.mockClear().mockResolvedValueOnce(new Response(null, {status: 429, headers: {'Retry-After': '900'}}))
  const manage = (action: Record<string, unknown>) => manageBlogs(worker, origin, viewer, action)
  await expect(manage({action: 'sync', repoId})).rejects.toMatchObject({status: 429})
  await expect(manage({action: 'sync', repoId: sibling.repoId})).rejects.toMatchObject({status: 429})
  await expect(manage({action: 'connect', repo: 'third'})).rejects.toMatchObject({status: 429})
  await consumeImports([message(sibling)], worker)
  await refreshDue(worker)
  expect(verify).toHaveBeenCalledTimes(1)
})

it('persists a queued GitHub cooldown across redelivery, cron and manual sync', async () => {
  const {worker, posts, send, connect} = queuedBlog()
  await connect()
  const job = message(send.mock.calls[0][0])
  verify.mockClear().mockResolvedValueOnce(new Response(null, {status: 429, headers: {'Retry-After': '900'}}))
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await consumeImports([job], worker)
    expect(job.ack).toHaveBeenCalledTimes(1)
    expect(job.retry).not.toHaveBeenCalled()
    expect(await schedule()).toEqual({lease_until: 0, failures: 1, next_check: now + 900_000})
    clock.mockReturnValue(now + 899_999)
    await consumeImports([message(job.body)], worker)
    await refreshDue(worker)
    await expect(manageBlogs(worker, origin, viewer, {action: 'sync', repoId})).rejects.toMatchObject({status: 429})
    expect(verify).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(now + 900_000)
    await refreshDue(worker)
    expect(await bodyRefs()).toHaveLength(posts.length)
    expect(verify).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
    log.mockRestore()
  }
})

it('retries only the failed message when D1 is unavailable before the claim', async () => {
  const {worker, send, connect} = queuedBlog()
  await connect()
  const job = message(send.mock.calls[0][0])
  const malformed = message(null)
  const DB = new Proxy(env.DB, {
    get() {
      throw new Error('D1 unavailable')
    },
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await consumeImports([job, malformed], {...worker, DB})
  } finally {
    log.mockRestore()
  }
  expect(job.retry).toHaveBeenCalledTimes(1)
  expect(job.ack).not.toHaveBeenCalled()
  expect(malformed.ack).toHaveBeenCalledTimes(1)
  expect(malformed.retry).not.toHaveBeenCalled()
  expect(verify).toHaveBeenCalledTimes(1)
})

async function pauseScheduledPull() {
  await due()
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<Response>()
  pages.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const finished = refreshDue(env)
  await started.promise
  return {pending, finished}
}

it('skips a leased source until expiry and ignores the original worker when it finally finishes', async () => {
  await connect()
  verify.mockClear()
  const now = Date.now()
  const expires = now + 5 * 60_000
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const {pending, finished} = await pauseScheduledPull()
  try {
    expect(await schedule()).toMatchObject({lease_until: expires})
    clock.mockReturnValue(expires - 1)
    await refreshDue(env)
    expect(verify).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(expires)
    publish([{...first, entry: {...first.entry, title: 'Recovered'}}])
    await refreshDue(env)
    expect(verify).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
    pending.resolve(Response.json({...manifest, articles: [{...first.entry, title: 'Stale'}]}))
    await finished
  }
  expect(await articles()).toMatchObject([{title: 'Recovered'}])
  expect(await schedule()).toEqual({lease_until: 0, failures: 0, next_check: expires + 3_600_000})
})

it.each(['sync', 'disconnect'])('a manual %s supersedes an in-flight scheduled pull', async action => {
  await connect()
  const {pending, finished} = await pauseScheduledPull()
  await manageBlogs(env, origin, viewer, {action, repoId})
  const winner = await schedule()
  if (action === 'sync') expect(winner).toMatchObject({lease_until: 0, failures: 0})
  else expect(winner).toBeNull()
  // A stale withdrawal cannot delete a newer sync, and a stale index cannot revive a disconnected blog.
  pending.resolve(
    action === 'sync' ? new Response(null, {status: 410}) : Response.json({...manifest, articles: [first.entry]}),
  )
  await finished
  expect(await schedule()).toEqual(winner)
  expect(await articles()).toHaveLength(action === 'sync' ? 2 : 0)
})

it('releases failed leases, doubles the retry delay up to an hour and resets after recovery', async () => {
  await connect()
  await due()
  const before = await articles()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-04-17T10:00:00Z'))
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    let attempts = 0
    verify.mockClear()
    for (const minutes of [1, 2, 4, 8, 16, 32, 60, 60]) {
      verify.mockResolvedValueOnce(new Response(null, {status: 503}))
      await refreshDue(env)
      attempts++
      const retry = Date.now() + minutes * 60_000
      expect(await schedule()).toEqual({lease_until: 0, failures: Math.min(attempts, 6), next_check: retry})
      clock.mockReturnValue(retry - 1)
      await refreshDue(env)
      expect(verify).toHaveBeenCalledTimes(attempts)
      clock.mockReturnValue(retry)
    }
    expect(await articles()).toEqual(before)
    await refreshDue(env)
    expect(await schedule()).toEqual({lease_until: 0, failures: 0, next_check: Date.now() + 3_600_000})
  } finally {
    clock.mockRestore()
    log.mockRestore()
  }
})

it('keeps a verification cooldown through a signed deployment, manual sync and duplicate connection', async () => {
  await connect()
  const before = await articles()
  await due()
  verify.mockClear()
  pages.mockClear()
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const issuer = deploymentIssuer(origin)
  vi.stubGlobal('fetch', async () => Response.json(issuer.jwks))
  try {
    verify.mockResolvedValueOnce(new Response(null, {status: 429, headers: {'Retry-After': '900'}}))
    await refreshDue(env)
    expect(await schedule()).toEqual({lease_until: 0, failures: 1, next_check: now + 900_000})
    await notifyDeployment(
      new Request(origin + '/api/deployments', {
        method: 'POST',
        headers: {Authorization: 'Bearer ' + (await issuer.issue())},
      }),
      {...env, DEPLOYMENT_ORIGIN: origin},
    )
    expect(await schedule()).toMatchObject({failures: 0})
    clock.mockReturnValue(now + 899_999)
    await refreshDue(env)
    await expect(sync()).rejects.toMatchObject({status: 429})
    await expect(connect()).rejects.toMatchObject({status: 429})
    expect(verify).toHaveBeenCalledTimes(1)
    expect(pages).not.toHaveBeenCalled()
    expect(await articles()).toEqual(before)
    clock.mockReturnValue(now + 900_000)
    await refreshDue(env)
    expect(verify).toHaveBeenCalledTimes(2)
    expect(pages).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
    clock.mockRestore()
    log.mockRestore()
  }
})

it('honors an HTTP date from a manual verification outage while permitting disconnect', async () => {
  await connect()
  const now = Date.parse('2026-04-17T10:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  verify.mockClear()
  try {
    verify.mockResolvedValueOnce(
      new Response(null, {status: 503, headers: {'Retry-After': new Date(now + 300_000).toUTCString()}}),
    )
    await expect(sync()).rejects.toMatchObject({status: 503})
    await due()
    clock.mockReturnValue(now + 299_999)
    await refreshDue(env)
    await expect(sync()).rejects.toMatchObject({status: 429})
    expect(verify).toHaveBeenCalledTimes(1)
    await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId})
    expect(await blogs()).toEqual([])
  } finally {
    clock.mockRestore()
  }
})

it('bounds verification delays, ignores malformed values, and preserves the exponential retry floor', async () => {
  await connect()
  await due()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-04-17T10:00:00Z'))
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    for (const [value, minutes] of [
      [null, 1],
      ['1e4', 2],
      ['2027-01-01', 4],
      ['10', 8],
      ['9999999999', 1440],
    ] as const) {
      const headers = new Headers()
      if (value) headers.set('Retry-After', value)
      verify.mockResolvedValueOnce(new Response(null, {status: 429, headers}))
      await refreshDue(env)
      const retry = Date.now() + minutes * 60_000
      expect(await schedule()).toMatchObject({next_check: retry, lease_until: 0})
      clock.mockReturnValue(retry)
    }
    await refreshDue(env)
    expect(await schedule()).toMatchObject({failures: 0})
  } finally {
    clock.mockRestore()
    log.mockRestore()
  }
})

it('leases only the two active pulls and serves the oldest eight sources before the remaining backlog', async () => {
  const sites = Array.from({length: 10}, (_, i) => ({
    ...site,
    repoId: i + 1,
    repo: 'journal-' + i,
    baseUrl: baseUrl + '/' + i,
  }))
  const lookup = (request: Request) => sites.find(item => item.repo === new URL(request.url).searchParams.get('repo'))!
  verify.mockImplementation(async request => Response.json(lookup(request)))
  pages.mockImplementation(async request => {
    const {repo, baseUrl} = sites.find(item => request.url === item.baseUrl + '/community.json')!
    return Response.json({...manifest, repo, baseUrl, articles: []})
  })
  for (const {repo} of sites) await manageBlogs(env, origin, viewer, {action: 'connect', repo})
  // The highest IDs have waited the longest.
  await env.DB.prepare('UPDATE blog_sources SET next_check=100-repo_id').run()
  verify.mockClear()
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<void>()
  verify.mockImplementation(async request => {
    if (verify.mock.calls.length === 2) started.resolve()
    await pending.promise
    return Response.json(lookup(request))
  })
  const tick = refreshDue(env)
  await started.promise
  try {
    expect(
      await env.DB.prepare('SELECT count(*) AS active FROM blog_sources WHERE lease_until>0').first('active'),
    ).toBe(2)
  } finally {
    pending.resolve()
    await tick
  }
  const pulled = () => verify.mock.calls.map(([request]) => lookup(request).repoId).sort((a, b) => a - b)
  expect(pulled()).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
  verify.mockClear()
  await refreshDue(env)
  expect(pulled()).toEqual([1, 2])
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
  pending.resolve(Response.json({...manifest, articles: [{...first.entry, topics: ['late', 'stale']}]}))
  await expect(stale).rejects.toMatchObject({status: 409})
  expect(await articles()).toEqual(before)
  expect(await env.DB.prepare("SELECT 1 FROM blog_article_topics WHERE topic = 'stale'").first()).toBeNull()
  expect(await blogs()).toHaveLength(action === 'sync' ? 1 : 0)
})

it('stores only sanitized content in R2 and embeds the shared thread only for the configured service', async () => {
  const file = published()
  publish([file])
  await connect()
  const [request] = pages.mock.calls[1]
  expect(request.url).toBe(file.url)
  expect(request.redirect).toBe('manual')
  expect(Object.fromEntries(request.headers)).toEqual({accept: 'application/json'})
  const [{id}] = await articles()
  expect(await articles()).toMatchObject([{id, readable: true}])
  expect(await profile(env.DB, viewer.id, null, null)).toMatchObject({items: [{id, readable: true}]})
  const current = await read(id)
  expect(current.inline).toBe(true)
  expect(new URL(current.article.threadUrl!).searchParams.get('article')).toBe(discussionUrl)
  expect(current.body).toEqual({
    ...body,
    html: '<h1>猫</h1><h2 id="article-map">Map</h2><img src="https://blog.example/100%25/city.png">',
  })
  const [key] = await storedKeys()
  expect(await (await env.ARTICLES.get(key))?.json()).toEqual(current.body)

  // Changing the thread host or title must not recopy an unchanged body.
  const custom = 'https://comments.example'
  publish([{...file, entry: {...file.entry, title: 'New title'}}], custom)
  await sync()
  await sync()
  expect(await read(id)).toMatchObject({inline: false, article: {title: 'New title'}})
  expect((await read(id, custom)).inline).toBe(true)
  expect((await read(id, custom + '.other')).inline).toBe(false)
  expect(await storedKeys()).toEqual([key])
  expect(pages.mock.calls.filter(([request]) => request.url === file.url)).toHaveLength(1)
})

it('keeps the last complete publication after mismatched, malformed or missing body files', async () => {
  publish([published()])
  await connect()
  const [{id}] = await articles()
  const before = await read(id)
  const next = published({...body, html: '<h1>Edited</h1>'})
  for (const invalid of [
    {...next, content: next.content + ' '}, // Exact bytes, including trailing whitespace.
    published(body, '{'),
    published(body, JSON.stringify({...body, toc: 'invalid'})),
    published(body, serializeCommunityBody({...body, canonicalUrl: baseUrl + '/posts/other'})),
    published({...body, html: '<script>empty()</script>'}),
    {...next, url: next.url + '.missing'},
  ]) {
    publish([{...invalid, entry: {...invalid.entry, title: 'Unpublished edit'}}])
    await expect(sync()).rejects.toMatchObject({status: 422})
    expect(await read(id)).toEqual(before)
  }
  expect(await storedKeys()).toHaveLength(1)
  publish([next])
  await sync()
  expect((await read(id)).body.html).toBe('<h1>Edited</h1>')
  expect(await storedKeys()).toHaveLength(2)
  await collectArticles(env)
  expect(await storedKeys()).toHaveLength(1)
  expect((await read(id)).body.html).toBe('<h1>Edited</h1>')
})

it('finishes large archives on the next scheduled check without fetching completed bodies twice', async () => {
  const files = Array.from({length: 10}, (_, i) => published({...body, canonicalUrl: baseUrl + '/posts/' + i}))
  publish(files)
  await connect()
  const initial = await articles()
  expect(initial).toHaveLength(10)
  expect(initial.filter(row => row.kind === 'article' && row.readable)).toHaveLength(8)
  const pending = initial.find(row => row.kind === 'article' && !row.readable)!
  await expect(read(pending.id)).rejects.toMatchObject({status: 404})
  await refreshDue(env)
  expect((await articles()).every(row => row.kind === 'article' && row.readable)).toBe(true)
  expect((await read(pending.id)).article.id).toBe(pending.id)
  await refreshDue(env)
  expect(verify).toHaveBeenCalledTimes(2)
  expect(await storedKeys()).toHaveLength(10)
  for (const file of files) expect(pages.mock.calls.filter(([request]) => request.url === file.url)).toHaveLength(1)
})

it('reads packed UTF-8 articles independently and erases only the withdrawn range and its images', async () => {
  const image = (i: number) => ({
    url: baseUrl + '/assets/' + i + '.png',
    hash: createHash('sha256')
      .update('image-' + i)
      .digest('hex'),
  })
  const posts = Array.from({length: 32}, (_, i) =>
    published({
      ...body,
      canonicalUrl: baseUrl + '/posts/' + i,
      html: '<p>猫 🐈 ' + i + '</p><script>bad()</script><img src="../assets/' + i + '.png">',
      images: [image(i)],
    }),
  )
  publish(posts)
  await connect()
  const initial = await storedKeys()
  expect(initial).toHaveLength(8)
  await refreshDue(env)
  const keys = (await storedKeys()).filter(key => !initial.includes(key))
  expect(keys).toHaveLength(1)
  const [pack] = keys
  expect(pack).toMatch(/\.pack$/)
  const rows = await bodyRefs()
  const path = (i: number, source = i) => '/article-media/' + posts[i].entry.bodyHash + '/' + image(source).hash
  for (const i of [0, 8, 19, 31]) {
    const {body} = await read(rows[i].id)
    expect(body.html).toBe('<p>猫 🐈 ' + i + '</p><img src="' + path(i) + '">')
    expect(body).not.toHaveProperty('images')
  }
  for (const i of [19, 31]) {
    pages.mockResolvedValueOnce(new Response('image-' + i))
    expect(await (await articleImage(env, path(i), false)).text()).toBe('image-' + i)
  }
  // A cached image still needs the correct article hash, even inside one pack.
  expect((await articleImage(env, path(31, 19), false)).status).toBe(404)
  const packedBytes = async () => Buffer.from(await (await env.ARTICLES.get(pack))!.arrayBuffer())
  const before = await packedBytes()
  const [key, range] = rows[19].body_key.split('#')
  expect(key).toBe(pack)
  expect(range).toMatch(/^\d+:\d+\.media$/)
  const [offset, length] = range.replace('.media', '').split(':').map(Number)
  expect(before.subarray(offset, offset + length).toString()).toContain('猫 🐈 19')
  publish(posts.filter((_, i) => i !== 19))
  await sync()
  await expect(read(rows[19].id)).rejects.toMatchObject({status: 404})
  expect((await articleImage(env, path(19), false)).status).toBe(404)
  await collectArticles(env)
  expect((await packedBytes()).equals(before.fill(0, offset, offset + length))).toBe(true)
  // A reader could already have obtained this key before D1 revoked it.
  expect(await getStoredBody(env.ARTICLES, rows[19].body_key)).toBeNull()
  expect(await storedKeys()).not.toContain(rows[19].body_key + '/' + image(19).hash)
  expect((await read(rows[31].id)).body.html).toContain('猫 🐈 31')
  expect(await (await articleImage(env, path(31), false)).text()).toBe('image-31')
  await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId})
  await collectArticles(env)
  expect(await storedKeys()).toEqual([])
  expect(await env.DB.prepare('SELECT * FROM article_cleanup').first()).toBeNull()
})

it('bounds packs by encoded bytes and stores an oversized article on its own', async () => {
  const posts = Array.from({length: 17}, (_, i) =>
    published({
      ...body,
      canonicalUrl: baseUrl + '/posts/' + i,
      html: '<p>' + '猫'.repeat(i < 8 ? 1 : i === 12 ? 180_000 : 44_000) + '</p>',
    }),
  )
  publish(posts)
  await connect()
  await refreshDue(env)
  const {objects} = await env.ARTICLES.list()
  const packed = objects.filter(object => object.key.endsWith('.pack'))
  expect(packed.length).toBeGreaterThan(1)
  expect(packed.every(object => object.size <= 512 * 1024)).toBe(true)
  const results = await bodyRefs()
  expect(results[12].body_key).toMatch(/\.json$/)
  for (const i of [11, 12, 13]) expect((await read(results[i].id)).body.canonicalUrl).toBe(posts[i].entry.canonicalUrl)
})

it('keeps one object per article when packing is disabled for a scheduled import', async () => {
  const posts = Array.from({length: 32}, (_, i) => standalone('single-' + i, article.publishedAt))
  publish(posts)
  await connect()
  await refreshDue({...env, SINGLE_ARTICLE_OBJECTS: true})
  const keys = await storedKeys()
  expect(keys).toHaveLength(posts.length)
  expect(keys.every(key => key.endsWith('.json'))).toBe(true)
})

it('shrinks the first retry after a Worker stops without releasing its lease', async () => {
  const posts = Array.from({length: 160}, (_, i) => standalone('expired-' + i, article.publishedAt))
  publish(posts)
  await connect()
  await env.DB.prepare('UPDATE blog_sources SET lease_until=1 WHERE repo_id=?').bind(repoId).run()
  await refreshDue(env)
  expect(await bodyRefs()).toHaveLength(8 + 128)
  expect((await storedKeys()).every(key => key.endsWith('.json'))).toBe(true)
  expect(await schedule()).toMatchObject({lease_until: 0, failures: 0})
  await refreshDue(env)
  expect(await bodyRefs()).toHaveLength(posts.length)
  expect((await storedKeys()).filter(key => key.endsWith('.pack'))).toHaveLength(1)
})

it('prevents a stale collector from restoring a second withdrawn article in the same pack', async () => {
  const posts = Array.from({length: 20}, (_, i) => standalone('race-' + i, article.publishedAt))
  publish(posts)
  await connect()
  await refreshDue(env)
  const rows = await bodyRefs()
  const [pack] = rows[19].body_key.split('#')
  publish(posts.slice(0, -1))
  await sync()
  const racing = new Proxy(env.ARTICLES, {
    get(bucket, property) {
      if (property !== 'put') return Reflect.get(bucket, property)
      return async (...args: Parameters<typeof bucket.put>) => {
        // Pause between the first collector's GET and PUT. A second collector
        // sees both withdrawals and gets its conditional write in first.
        publish(posts.slice(0, -2))
        await sync()
        await collectArticles(env)
        return bucket.put(...args)
      }
    },
  })
  await expect(collectArticles({...env, ARTICLES: racing})).rejects.toThrow('raced another collector')
  const text = await (await env.ARTICLES.get(pack))!.text()
  expect(text).not.toContain('race-18')
  expect(text).not.toContain('race-19')
  expect((await read(rows[17].id)).body.canonicalUrl).toBe(posts[17].entry.canonicalUrl)
})

it('rejects missing or malformed body hashes without changing the previous snapshot', async () => {
  await connect()
  const before = await articles()
  const keys = await storedKeys()
  const snapshot = await read(before[0].id)
  for (const bodyHash of [undefined, '', 'bad-hash', 1]) {
    pages.mockResolvedValueOnce(Response.json({...manifest, articles: [{...first.entry, bodyHash}]}))
    await expect(sync()).rejects.toMatchObject({status: 422})
    expect(await articles()).toEqual(before)
    expect(await read(before[0].id)).toEqual(snapshot)
    expect(await storedKeys()).toEqual(keys)
  }
})

it.each(['removal', 'disconnect'])('immediately withdraws a full copy on %s before cleanup runs', async mode => {
  publish([published()])
  await connect()
  const [{id}] = await articles()
  if (mode === 'disconnect') {
    await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId})
  } else {
    publish([])
    await sync()
    expect(await blogs()).toMatchObject([{repoId, articles: 0}])
  }
  expect(await articles()).toEqual([])
  await expect(read(id)).rejects.toMatchObject({status: 404})
  expect(await env.DB.prepare('SELECT 1 FROM blog_article_topics').first()).toBeNull()
  expect(await storedKeys()).toHaveLength(1)
  await collectArticles(env)
  expect(await storedKeys()).toEqual([])
})

it('reclaims an abandoned upload after a stale sync without touching the winning copy', async () => {
  publish([published()])
  await connect()
  const [{id}] = await articles()
  const late = published({...body, html: '<p>Late</p>'})
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<Response>()
  pages.mockResolvedValueOnce(Response.json({...manifest, articles: [late.entry]}))
  pages.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const stale = sync()
  await started.promise
  publish([published({...body, html: '<p>Current</p>'})])
  await sync()
  pending.resolve(new Response(late.content))
  await expect(stale).rejects.toMatchObject({status: 409})
  await collectArticles(env)
  expect(await storedKeys()).toHaveLength(2) // Current copy and one unexpired upload.
  await env.DB.prepare('UPDATE article_cleanup SET delete_after=0').run()
  await collectArticles(env)
  expect(await storedKeys()).toHaveLength(1)
  expect((await read(id)).body.html).toBe('<p>Current</p>')
})

it('fails closed if the bucket or the matching publication is unavailable', async () => {
  publish([published()])
  await connect()
  const [{id}] = await articles()
  const [key] = await storedKeys()
  await expect(readArticle(env.DB, undefined, id, origin)).rejects.toMatchObject({status: 503})
  await env.ARTICLES.put(key, JSON.stringify({...body, canonicalUrl: baseUrl + '/posts/other'}))
  await expect(read(id)).rejects.toMatchObject({status: 503})
  await env.ARTICLES.delete(key)
  await expect(read(id)).rejects.toMatchObject({status: 503})
})

it('serves verified local images through R2 only while the matching article is active', async () => {
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X3ioAAAAASUVORK5CYII=',
    'base64',
  )
  const hash = createHash('sha256').update(bytes).digest('hex')
  const url = baseUrl + '/assets/city%20100%25.png'
  const file = published({
    ...body,
    html: '<img src="../assets/city%20100%25.png?v=2"><img src="https://other.example/image.png">',
    images: [{url, hash}],
  })
  publish([file])
  await connect()
  const [{id}] = await articles()
  const path = '/article-media/' + file.entry.bodyHash + '/' + hash
  const result = await read(id)
  expect(result.body.html).toContain('src="' + path + '"')
  expect(result.body.html).toContain('src="https://other.example/image.png"')
  expect(result.body).not.toHaveProperty('images')
  expect((await articleImage(env, path.replace(hash, 'b'.repeat(64)), false)).status).toBe(404)
  expect((await articleImage(env, path, true)).headers.get('content-type')).toBe('image/png')
  const attempts = pages.mock.calls.length
  pages.mockResolvedValueOnce(new Response('wrong image'))
  expect((await articleImage(env, path, false)).status).toBe(502)
  expect(await storedKeys()).toHaveLength(1)
  pages.mockResolvedValueOnce(new Response(bytes))
  for (const i of [1, 2]) {
    const image = await articleImage(env, path, false)
    expect(image.status).toBe(200)
    expect(image.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes)
    expect(pages.mock.calls[attempts + i - 1][0].url).toBe(url)
  }
  expect(pages.mock.calls).toHaveLength(attempts + 2)
  expect(await storedKeys()).toHaveLength(2)
  await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId})
  expect((await articleImage(env, path, false)).status).toBe(404)
  await collectArticles(env)
  expect(await storedKeys()).toEqual([])
})

function partition(groups: CommunityArticle[][]) {
  const parts = groups.map(group => {
    const text = JSON.stringify(group)
    const hash = createHash('sha256').update(text).digest('hex')
    return {
      text,
      url: baseUrl + '/' + communityManifestPartPath(hash),
      hash,
      bytes: Buffer.byteLength(text),
      count: group.length,
    }
  })
  const root = {
    owner,
    repo,
    baseUrl,
    commentsOrigin: manifest.commentsOrigin,
    category: manifest.category,
    version: 2,
    parts: parts.map(({hash, bytes, count}) => ({hash, bytes, count})),
  }
  return {root, parts}
}

it('verifies the root before requesting parts and retains the previous index on a partial or inconsistent deployment', async () => {
  await connect()
  const before = await articles()
  const changed = {...first.entry, title: 'A different title'}
  const {root, parts} = partition([[changed], [files[1].entry]])
  const [a, b] = parts
  pages.mockClear()
  pages.mockResolvedValueOnce(Response.json({...root, repo: 'wrong'}))
  await expect(sync()).rejects.toMatchObject({status: 422})
  expect(pages).toHaveBeenCalledTimes(1)
  pages.mockClear()
  const badCount = {...root, parts: [{...root.parts[0], count: 2}, root.parts[1]]}
  pages.mockResolvedValueOnce(Response.json(badCount)).mockResolvedValueOnce(new Response(a.text))
  await expect(sync()).rejects.toMatchObject({status: 422})
  expect(pages).toHaveBeenCalledTimes(2)
  for (const problem of [
    new Response(null, {status: 410}),
    new Response(null, {status: 404}),
    new Response(b.text.replace('plain', 'other')),
    new Response(b.text.slice(0, -1)),
    new Response(b.text + ' '),
  ]) {
    pages
      .mockResolvedValueOnce(Response.json(root))
      .mockResolvedValueOnce(new Response(a.text))
      .mockResolvedValueOnce(problem)
    await expect(sync()).rejects.toMatchObject({status: 422})
    expect(await articles()).toEqual(before)
    expect(await blogs()).toHaveLength(1)
  }
  const duplicate = partition([[changed], [first.entry]])
  pages.mockResolvedValueOnce(Response.json(duplicate.root))
  for (const {text} of duplicate.parts) pages.mockResolvedValueOnce(new Response(text))
  await expect(sync()).rejects.toMatchObject({status: 422})
  expect(await articles()).toEqual(before)
  pages.mockClear()
  pages
    .mockResolvedValueOnce(Response.json(root))
    .mockResolvedValueOnce(new Response(a.text))
    .mockResolvedValueOnce(new Response(b.text))
  await sync()
  expect(pages.mock.calls.map(([request]) => request.url)).toEqual([baseUrl + '/community.json', a.url, b.url])
  expect(await articles()).toMatchObject([{id: before[0].id, title: changed.title}, {id: before[1].id}])
})

it('resumes a verified multipart index without downloading parts or touching tags, then checks the Pages identity again', async () => {
  const posts = Array.from({length: 18}, (_, i) => published({...body, canonicalUrl: baseUrl + '/posts/' + i}))
  const entries = posts.map(post => post.entry)
  const {root, parts} = partition([entries.slice(0, 9), entries.slice(9)])
  const rootUrl = baseUrl + '/community.json'
  pages.mockImplementation(async request => {
    if (request.url.endsWith('/community.json')) return Response.json(root)
    const part = parts.find(part => request.url === part.url)
    if (part) return new Response(part.text)
    const post = posts.find(post => request.url === post.url)
    return post ? new Response(post.content) : new Response(null, {status: 404})
  })
  await connect()
  expect(await storedKeys()).toHaveLength(8)
  pages.mockClear()
  await env.DB.prepare(
    `CREATE TRIGGER prevent_retag BEFORE UPDATE OF topic ON blog_articles
    BEGIN SELECT RAISE(ABORT, 'Rewrote article tags'); END`,
  ).run()
  try {
    await sync()
    await sync()
  } finally {
    await env.DB.prepare('DROP TRIGGER prevent_retag').run()
  }
  const requests = pages.mock.calls.map(([request]) => request.url)
  expect(requests.filter(url => url === rootUrl)).toHaveLength(2)
  expect(requests.filter(url => url !== rootUrl).sort()).toEqual(
    posts
      .slice(8)
      .map(post => post.url)
      .sort(),
  )
  expect(await storedKeys()).toHaveLength(18)
  expect(await env.DB.prepare('SELECT * FROM article_cleanup').first()).toBeNull()
  verify.mockResolvedValueOnce(Response.json({...site, baseUrl: 'https://changed.example'}))
  await expect(sync()).rejects.toMatchObject({status: 422})
  expect(await articles()).toHaveLength(18)
})

it('only writes the changed rows, preserves bookmarks and drops entries moved into the future', async () => {
  const extra = standalone('other', article.publishedAt)
  publish([...files, extra])
  await connect()
  const rows = await articles()
  const id = rows.find(row => row.kind === 'article' && row.canonicalUrl === article.canonicalUrl)!.id
  const plain = rows.find(row => row.kind === 'article' && row.canonicalUrl === files[1].entry.canonicalUrl)!.id
  const save = env.DB.prepare("INSERT INTO bookmarks VALUES (12, 'article', ?, 1)")
  await env.DB.batch([save.bind(id), save.bind(plain)])
  const next = {...first, entry: {...first.entry, topics: ['cats', 'new']}}
  const scheduled = {...files[1], entry: {...files[1].entry, publishedAt: '2999-01-01T00:00:00.000Z'}}
  publish([next, scheduled, extra])
  await env.DB.prepare(
    `CREATE TRIGGER prevent_reindex BEFORE UPDATE ON blog_articles
    WHEN OLD.canonical_url LIKE '%/posts/other' BEGIN SELECT RAISE(ABORT, 'Rewrote unmodified post'); END`,
  ).run()
  pages.mockClear()
  try {
    await sync()
  } finally {
    await env.DB.prepare('DROP TRIGGER prevent_reindex').run()
  }
  expect(pages).toHaveBeenCalledTimes(1)
  expect((await read(id)).article.topics).toEqual(['cats', 'new'])
  expect((await env.DB.prepare('SELECT entry_id FROM bookmarks WHERE user_id = 12').all()).results).toEqual([
    {entry_id: id},
  ])
  await expect(read(plain)).rejects.toMatchObject({status: 404})
  await collectArticles(env)
  expect(await storedKeys()).toHaveLength(2)
})

it('keeps legacy article IDs and bodies when upgrading an unfinished v1 index', async () => {
  const posts = Array.from({length: 9}, (_, i) => standalone('legacy-' + i, article.publishedAt))
  publish(posts)
  await connect()
  const ids = (await articles()).map(row => row.id)
  await env.DB.batch([
    env.DB.prepare("UPDATE blog_sources SET manifest_hash=''"),
    env.DB.prepare('UPDATE blog_articles SET revision=(SELECT revision FROM blog_sources)'),
  ])
  pages.mockClear()
  await sync()
  expect((await articles()).map(row => row.id)).toEqual(ids)
  expect(pages.mock.calls.map(([request]) => request.url)).toEqual([baseUrl + '/community.json', posts[8].url])
  expect(await storedKeys()).toHaveLength(9)
})

it('abandons an entire stale batch safely when posts are withdrawn during a continuation', async () => {
  const posts = Array.from({length: 12}, (_, i) => standalone('batch-' + i, article.publishedAt))
  publish(posts)
  await connect()
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<Response>()
  const serving = pages.getMockImplementation()!
  pages.mockImplementation(request => {
    if (request.url === posts[11].url) {
      started.resolve()
      return pending.promise
    }
    return serving(request)
  })
  const late = sync()
  await started.promise
  publish(posts.slice(0, 8))
  await sync()
  pending.resolve(new Response(posts[11].content))
  await expect(late).rejects.toMatchObject({status: 409})
  expect(await storedKeys()).toHaveLength(12)
  expect(await env.DB.prepare('SELECT count(*) FROM article_cleanup').first('count(*)')).toBe(1)
  await env.DB.prepare('UPDATE article_cleanup SET delete_after=0').run()
  await collectArticles(env)
  expect(await storedKeys()).toHaveLength(8)
  expect(await articles()).toHaveLength(8)
})

it('makes an upcoming publication due before the normal hourly check', async () => {
  const now = Date.parse('2026-04-17T10:00:00Z')
  const scheduled = now + 300_000
  const post = standalone('soon', new Date(scheduled).toISOString())
  publish([first, post])
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    await connect()
    const due = () => env.DB.prepare('SELECT next_check FROM blog_sources').first('next_check')
    expect(await due()).toBe(scheduled)
    await refreshDue(env)
    expect(await articles()).toHaveLength(1)
    clock.mockReturnValue(scheduled)
    await refreshDue(env)
    expect(await articles()).toHaveLength(2)
    expect(await due()).toBe(scheduled + 3_600_000)
  } finally {
    clock.mockRestore()
  }
})

it('limits aggregate body bytes and resumes even when fewer than eight bodies fit', async () => {
  const posts = Array.from({length: 6}, (_, i) => {
    const post = {...body, canonicalUrl: baseUrl + '/posts/large-' + i}
    return published(post, serializeCommunityBody(post) + ' '.repeat(750_000))
  })
  publish(posts)
  await connect()
  expect(await storedKeys()).toHaveLength(3)
  expect(await articles()).toHaveLength(6)
  await refreshDue(env)
  expect(await storedKeys()).toHaveLength(6)
  expect(await env.DB.prepare('SELECT * FROM article_cleanup').first()).toBeNull()
})

it('backs off to small copies after a failed large batch and reclaims every abandoned object', async () => {
  const posts = Array.from({length: 270}, (_, i) => standalone('queue-' + i, article.publishedAt))
  publish(posts)
  await connect()
  const initial = new Set(await storedKeys())
  const serving = pages.getMockImplementation()!
  pages.mockImplementation(request =>
    request.url === posts[269].url ? Promise.resolve(new Response(null, {status: 503})) : serving(request),
  )
  const count = () => env.DB.prepare('SELECT count(body_key) AS ready FROM blog_articles').first('ready')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await refreshDue(env)
  } finally {
    log.mockRestore()
  }
  expect(await count()).toBe(8)
  expect(await schedule()).toMatchObject({failures: 1, lease_until: 0})
  const abandoned = (await storedKeys()).filter(key => !initial.has(key))
  expect(abandoned).toHaveLength(8)
  expect(abandoned.every(key => key.endsWith('.pack'))).toBe(true)
  await env.DB.prepare('UPDATE article_cleanup SET delete_after=0').run()
  await due()
  await refreshDue(env)
  expect(await count()).toBe(136)
  const retried = await storedKeys()
  expect(retried).toHaveLength(136)
  expect(abandoned.some(key => retried.includes(key))).toBe(false)
  expect(await schedule()).toMatchObject({failures: 0, lease_until: 0})
  publish(posts)
  await refreshDue(env)
  expect(await count()).toBe(270)
  expect(await storedKeys()).toHaveLength(136 + 5) // Five new packs for the remaining 134 articles.
  expect((await read((await bodyRefs())[269].id)).body.canonicalUrl).toBe(posts[269].entry.canonicalUrl)
  expect(await env.DB.prepare('SELECT * FROM article_cleanup').first()).toBeNull()
}, 20_000)
