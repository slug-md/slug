import {readFileSync} from 'node:fs'
import type {D1Database} from '@cloudflare/workers-types'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import type {Feed, Thread, Viewer} from '../src/model'
import {forum} from '../worker/forum'

let db: D1Database
let dispose: () => Promise<void>
const author = {id: 101, login: 'writer'}
const reader = {id: 102, login: 'reader'}
const moderator = {id: 103, login: 'moderator'}

beforeAll(async () => {
  const proxy = await getPlatformProxy<{DB: D1Database}>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  db = proxy.env.DB
  dispose = proxy.dispose
  const sql = readFileSync(new URL('../migrations/0001_forum.sql', import.meta.url), 'utf8')
  await db.batch(
    sql
      .split(';')
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => db.prepare(s)),
  )
})

afterAll(async () => {
  await dispose?.()
})

beforeEach(async () => {
  await db.batch([db.prepare('DELETE FROM forum_posts'), db.prepare('DELETE FROM blog_articles')])
})

function request(path: string, viewer: Viewer | null = null, data: Record<string, unknown> | null = null) {
  return forum(db, new URL('https://community.example/api/' + path), viewer, data, [moderator.id])
}

const feed = (search = '', viewer: Viewer | null = null) => request('feed?' + search, viewer) as Promise<Feed>
const thread = (id: string, viewer: Viewer | null = null, search = '') =>
  request('posts/' + id + '?' + search, viewer) as Promise<Thread>
const create = (data: Record<string, unknown> = {}) =>
  request('posts', author, {title: 'A question', body: 'Looking for **ideas**.', ...data}) as Promise<{id: string}>
const act = (post: string, user: Viewer | null, data: Record<string, unknown>) => request('posts/' + post, user, data)

it('reads native posts and Markdown comments anonymously, using only server-side identity', async () => {
  expect(await feed()).toEqual({items: [], topics: [], next: null})
  const {id} = await create({author: moderator, locked: true, topic: '  Open-Source  ', createdAt: 1})
  const comment = await act(id, reader, {action: 'comment', body: '  A **reply**  ', author: moderator})
  const result = await thread(id)
  expect(result.post).toMatchObject({
    id,
    author,
    topic: 'open-source',
    kind: 'discussion',
    locked: false,
    commentCount: 1,
    body: 'Looking for **ideas**.',
  })
  expect(result.post.createdAt).toBeGreaterThan(1)
  expect(result.comments).toMatchObject([{...comment, author: reader, body: 'A **reply**', liked: false}])
  const {items} = await feed()
  expect(items).toMatchObject([{id, commentCount: 1, author, excerpt: 'Looking for **ideas**.'}])
  expect(items[0]).not.toHaveProperty('body')
})

it('mixes external metadata with discussions but does not accept imports or local interactions on articles', async () => {
  const {id} = await create({topic: 'web'})
  const articleId = crypto.randomUUID()
  const url = 'https://blog.example/journal/posts/100%25'
  const insert = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    VALUES (?, 27, ?, 101, 'writer', 'An article', '100% open', 'web', 1234)
  `)
  await insert.bind(articleId, url).run()
  const article = {
    id: articleId,
    author,
    title: 'An article',
    excerpt: '100% open',
    kind: 'article',
    topic: 'web',
    createdAt: 1234,
    canonicalUrl: url,
  }
  expect(await feed()).toMatchObject({items: [{id}, article], topics: [{topic: 'web', count: 2}]})
  expect((await feed('kind=article&topic=web&q=100%25')).items).toEqual([article])
  expect((await feed('kind=discussion&q=IDEAS')).items).toMatchObject([{id}])
  expect((await feed('topic=other')).items).toEqual([])
  expect((await feed('q=WRITER')).items).toHaveLength(2)
  await expect(create({kind: 'article', canonicalUrl: url})).rejects.toMatchObject({status: 400})
  await expect(thread(articleId)).rejects.toMatchObject({status: 404})
  for (const data of [
    {action: 'comment', body: 'no'},
    {action: 'like', liked: true},
    {action: 'delete'},
    {action: 'lock', locked: true},
  ]) {
    await expect(act(articleId, moderator, data)).rejects.toThrow()
  }
  expect((await feed('kind=article')).items).toEqual([article])
})

it('paginates the merged feed using all tie-breakers even after new posts arrive', async () => {
  const ids = Array.from({length: 20}, () => crypto.randomUUID()).sort()
  const post = db.prepare(`
    INSERT INTO forum_posts(id, author_id, author_login, title, body, topic, created_at)
    VALUES (?, 101, 'writer', 'Title', 'Body', 'hello', 1234)
  `)
  const article = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    VALUES (?, 27, 'https://example.com/post', 101, 'writer', 'Title', 'Excerpt', 'hello', 1234)
  `)
  await db.batch([...ids.map(id => post.bind(id)), article.bind(ids[0])])
  const first = await feed()
  expect(first.items.map(row => row.id)).toEqual(ids.toReversed())
  expect(first.next).toBeTruthy()
  await create()
  const rest = await feed('cursor=' + first.next)
  expect(rest.items).toMatchObject([{kind: 'article', id: ids[0]}])
  expect(rest.next).toBeNull()
  expect(rest.topics).toEqual([])
})

it('preserves concurrent comments and returns the newest page first in chronological order', async () => {
  const {id} = await create()
  await Promise.all(Array.from({length: 32}, (_, i) => act(id, reader, {action: 'comment', body: 'Reply ' + i})))
  const first = await thread(id)
  expect(first.post.commentCount).toBe(32)
  expect(first.next).toBeTruthy()
  const second = await thread(id, null, 'cursor=' + first.next)
  expect(second.next).toBeNull()
  const comments = [...second.comments, ...first.comments]
  expect(new Set(comments.map(c => c.id)).size).toBe(32)
  expect(comments).toEqual(comments.toSorted((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))
})

it('makes concurrent likes idempotent, keeps them viewer-specific and scopes comment IDs to their post', async () => {
  const {id} = await create()
  const other = await create()
  await act(id, reader, {action: 'comment', body: 'OK'})
  const commentId = (await thread(id)).comments[0].id
  const like = {action: 'like', liked: true}
  await Promise.all(
    [reader, reader, author].flatMap(user => [act(id, user, like), act(id, user, {...like, commentId})]),
  )
  expect(await thread(id, reader)).toMatchObject({
    post: {liked: true, likeCount: 2},
    comments: [{liked: true, likeCount: 2}],
  })
  expect(await thread(id)).toMatchObject({post: {liked: false, likeCount: 2}, comments: [{liked: false, likeCount: 2}]})
  await expect(act(other.id, reader, {...like, commentId})).rejects.toMatchObject({status: 404})
  await expect(act(other.id, moderator, {action: 'delete', commentId})).rejects.toMatchObject({status: 403})
  await act(id, reader, {...like, liked: false})
  await act(id, reader, {...like, liked: false, commentId})
  expect((await feed('', reader)).items.find(item => item.id === id)).toMatchObject({liked: false, likeCount: 1})
  expect((await thread(id, reader)).comments).toMatchObject([{liked: false, likeCount: 1}])
  await act(id, author, {action: 'delete'})
  await expect(thread(id)).rejects.toMatchObject({status: 404})
  for (const table of ['post_likes', 'forum_comments', 'comment_likes']) {
    expect(await db.prepare('SELECT count(*) AS n FROM ' + table).first('n')).toBe(0)
  }
})

it('checks moderation and ownership by ID, including when names change or a thread is locked', async () => {
  const {id} = await create()
  await act(id, reader, {action: 'comment', body: 'OK'})
  const commentId = (await thread(id)).comments[0].id
  const lock = {action: 'lock', locked: true}
  await expect(act(id, {...author, login: moderator.login}, lock)).rejects.toMatchObject({status: 403})
  await expect(act(id, {...reader, login: author.login}, {action: 'delete'})).rejects.toMatchObject({status: 403})
  await expect(act(id, author, {action: 'delete', commentId})).rejects.toMatchObject({status: 403})
  await act(id, moderator, lock)
  expect((await thread(id)).post.locked).toBe(true)
  await expect(act(id, author, {action: 'comment', body: 'no'})).rejects.toMatchObject({status: 403})
  await expect(act(id, moderator, {action: 'like', liked: true})).rejects.toMatchObject({status: 403})
  await expect(act(id, author, {action: 'like', liked: true, commentId})).rejects.toMatchObject({status: 403})
  await act(id, {...reader, login: 'new-name'}, {action: 'delete', commentId})
  expect((await thread(id)).comments).toEqual([])
  await act(id, moderator, {...lock, locked: false})
  await act(id, reader, {action: 'comment', body: 'ok'})
  await act(id, moderator, {action: 'delete'})
  await expect(thread(id)).rejects.toMatchObject({status: 404})
})

it('rejects anonymous writes and malformed inputs without mutating state', async () => {
  await expect(request('posts', null, {title: 'Title', body: 'Body'})).rejects.toMatchObject({status: 401})
  for (const data of [
    {title: ' '},
    {title: 'x'.repeat(161)},
    {title: 'two\nlines'},
    {topic: '*'},
    {body: []},
    {body: 'x'.repeat(32001)},
  ])
    await expect(create(data)).rejects.toMatchObject({status: 400})
  for (const search of ['kind=foo', 'topic=!', 'q=' + 'x'.repeat(101), 'cursor=', 'cursor=bad'])
    await expect(feed(search)).rejects.toMatchObject({status: 400})
  const {id} = await create()
  await expect(act(id, null, {action: 'like', liked: true})).rejects.toMatchObject({status: 401})
  for (const data of [
    {action: 'comment', body: ' '},
    {action: 'comment', body: 'x'.repeat(8001)},
    {action: 'like', liked: 1},
    {action: 'delete', commentId: null},
    {action: 'bad'},
  ])
    await expect(act(id, author, data)).rejects.toMatchObject({status: 400})
  await expect(thread(id, null, 'cursor=invalid')).rejects.toMatchObject({status: 400})
  expect((await feed()).items).toMatchObject([{id, commentCount: 0, likeCount: 0}])
})
