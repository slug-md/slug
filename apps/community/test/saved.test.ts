import type {D1Database} from '@cloudflare/workers-types'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import type {SavedEntry} from '../src/model'
import {feed, savedFeed, thread} from '../worker/forum'
import {migrate} from './database'

let db: D1Database
let dispose: () => Promise<void>
const reader = {id: 102, login: 'reader'}
const other = {id: 103, login: 'reader'}
const list = crypto.randomUUID()
const saved = (search = '', viewer = reader) => savedFeed(db, new URLSearchParams(search), viewer)
const bookmark = (kind: SavedEntry['kind'], id: string, time: number, viewer = reader) =>
  db.prepare('INSERT INTO bookmarks VALUES (?, ?, ?, ?)').bind(viewer.id, kind, id, time)
const addToList = (kind: SavedEntry['kind'], id: string) =>
  db.prepare('INSERT INTO reading_list_items VALUES (?, ?, ?, ?)').bind(reader.id, list, kind, id)
const insertPost = `
  INSERT INTO forum_posts(id, author_id, author_login, title, body, topic, created_at)
  VALUES (?, 101, 'writer', 'Question', 'Looking for ideas', 'help', 50)
`
const insertArticle = `
  INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
  VALUES (?, 27, ?, 101, 'writer', 'Notes', '100% open', 'web', 10)
`
const canonicalUrl = 'https://blog.example/posts/notes'
const post = (id: string) => db.prepare(insertPost).bind(id)
const article = (id: string) => db.prepare(insertArticle).bind(id, canonicalUrl)

beforeAll(async () => {
  const proxy = await getPlatformProxy<{DB: D1Database}>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  db = proxy.env.DB
  dispose = proxy.dispose
  await migrate(db)
})

afterAll(async () => {
  await dispose?.()
})

beforeEach(async () => {
  await db.batch([
    db.prepare('DELETE FROM forum_posts'),
    db.prepare('DELETE FROM blog_articles'),
    db.prepare('DELETE FROM github_profiles'),
    db.prepare('DELETE FROM reading_lists'),
    db.prepare("INSERT INTO reading_lists VALUES (?, ?, 'Books', 'books', 1)").bind(reader.id, list),
  ])
})

it('filters live mixed entries in save order and retains that order in lists', async () => {
  const id = crypto.randomUUID()
  const unlisted = crypto.randomUUID()
  const avatarUrl = 'https://avatars.githubusercontent.com/u/101'
  await db.batch([
    post(id),
    post(unlisted),
    article(id),
    db.prepare("INSERT INTO blog_article_topics VALUES (?, 'reading', 1)").bind(id),
    db
      .prepare(
        "INSERT INTO github_profiles(author_id, author_login, avatar_url, updated_at) VALUES (101, 'writer', ?, 1)",
      )
      .bind(avatarUrl),
    bookmark('discussion', id, 100),
    bookmark('article', id, 300),
    bookmark('discussion', unlisted, 200),
    addToList('article', id),
    addToList('discussion', id),
  ])
  const author = {id: 101, login: 'writer', avatarUrl}
  const {items, next} = await saved()
  expect(items).toMatchObject([
    {
      id,
      author,
      kind: 'article',
      canonicalUrl,
      readable: false,
      topics: ['web', 'reading'],
      savedAt: 300,
      createdAt: 10,
    },
    {id: unlisted, kind: 'discussion', savedAt: 200},
    {
      id,
      author,
      kind: 'discussion',
      canonicalUrl: null,
      readable: false,
      topics: ['help'],
      savedAt: 100,
      createdAt: 50,
    },
  ])
  expect(next).toBeNull()
  expect((await saved('list=' + list)).items).toEqual([items[0], items[2]])
  expect((await saved('list=' + list + '&kind=discussion&q=IDEAS')).items).toEqual([items[2]])
  expect((await saved('kind=article&q=writer')).items).toEqual([items[0]])
  expect((await saved('q=100%25')).items).toEqual([items[0]])
  expect((await saved('kind=discussion&q=Notes')).items).toEqual([])
})

it('isolates lists and bookmark state by account, kind and entry even for identical IDs', async () => {
  const id = crypto.randomUUID()
  await db.batch([post(id), article(id), bookmark('discussion', id, 100), bookmark('article', id, 200, other)])
  expect(await saved('list=' + list)).toEqual({items: [], next: null})
  await addToList('discussion', id).run()
  await expect(saved('list=' + list, other)).rejects.toMatchObject({status: 404})
  expect((await saved('user_id=102', other)).items).toMatchObject([{kind: 'article'}])
  const params = new URLSearchParams()
  const [discussion, imported] = (await feed(db, params, null)).items
  expect(discussion).not.toHaveProperty('bookmarked')
  expect(imported).not.toHaveProperty('bookmarked')
  expect((await feed(db, params, reader)).items).toEqual([{...discussion, bookmarked: true}, imported])
  expect((await feed(db, params, other)).items).toEqual([discussion, {...imported, bookmarked: true}])
  expect((await thread(db, id, reader, null)).post.bookmarked).toBe(true)
  expect((await thread(db, id, other, null)).post).not.toHaveProperty('bookmarked')
  expect((await thread(db, id, null, null)).post).not.toHaveProperty('bookmarked')
})

it('paginates across identical save times and IDs, including within lists, after newer entries arrive', async () => {
  const ids = Array.from({length: 20}, () => crypto.randomUUID()).sort()
  const oldest = ids[0]
  await db.batch([
    ...ids.flatMap(id => [post(id), bookmark('discussion', id, 100), addToList('discussion', id)]),
    article(oldest),
    bookmark('article', oldest, 100),
    addToList('article', oldest),
  ])
  const first = await saved()
  expect(first.items.map(row => row.id)).toEqual(ids.toReversed())
  expect(first.next).toBe(`100:${oldest}:discussion`)
  expect(await saved('list=' + list)).toEqual(first)
  const latest = crypto.randomUUID()
  await db.batch([post(latest), bookmark('discussion', latest, 200), addToList('discussion', latest)])
  const last = await saved('cursor=' + first.next)
  expect(last).toMatchObject({items: [{id: oldest, kind: 'article'}], next: null})
  expect(await saved('list=' + list + '&cursor=' + first.next)).toEqual(last)
  expect(await saved('kind=discussion&q=notes')).toEqual({items: [], next: null})
  expect((await saved('q=notes')).items).toEqual(last.items)
})

it('reflects edits, article availability and source deletion without saving a copy', async () => {
  const id = crypto.randomUUID()
  await db.batch([
    post(id),
    article(id),
    bookmark('article', id, 100),
    bookmark('discussion', id, 200),
    db.prepare("UPDATE forum_posts SET title = 'Solved', body = 'Answer', topic = NULL"),
    db.prepare("UPDATE blog_articles SET title = 'Revised', topic = 'new', body_key = 'object'"),
  ])
  expect((await saved()).items).toMatchObject([
    {title: 'Solved', excerpt: 'Answer', topics: [], savedAt: 200},
    {title: 'Revised', topics: ['new'], readable: true, savedAt: 100},
  ])
  await db.prepare('DELETE FROM blog_articles').run()
  expect((await saved()).items).toMatchObject([{kind: 'discussion'}])
  await db.prepare('DELETE FROM forum_posts').run()
  expect(await saved()).toEqual({items: [], next: null})
})

it('rejects unknown lists, unsupported kinds, invalid searches and bad cursors', async () => {
  for (const id of ['', 'unknown', crypto.randomUUID()])
    await expect(saved('list=' + id)).rejects.toMatchObject({status: 404})
  for (const search of [
    'kind=comment',
    'q=' + 'a'.repeat(101),
    'q=%00',
    'cursor=',
    'cursor=123:' + crypto.randomUUID() + ':unknown',
  ])
    await expect(saved(search)).rejects.toMatchObject({status: 400})
})
