import type {D1Database} from '@cloudflare/workers-types'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {followStatus, followingList, isFollowing, setFollowing} from '../worker/follows'
import {feed} from '../worker/forum'
import {profile, saveProfile, syncGithubProfile} from '../worker/profiles'
import {migrate} from './database'

let db: D1Database
let dispose: () => Promise<void>
const author = {id: 101, login: 'writer'}
const reader = {id: 102, login: 'reader'}
const other = {id: 103, login: 'other'}
const github = {
  name: null,
  bio: null,
  website: null,
  avatarUrl: 'https://avatars.githubusercontent.com/u/101',
  observedAt: 100,
}
const follow = (authorId = author.id, following = true) => setFollowing(db, reader, {authorId, following})
const list = (after: string | null = null) => followingList(db, reader, after)
const timeline = (search = '') => feed(db, new URLSearchParams('scope=following&' + search), reader)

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
    db.prepare('DELETE FROM author_follows'),
    db.prepare('DELETE FROM github_profiles'),
    db.prepare('DELETE FROM forum_profiles'),
    db.prepare('DELETE FROM forum_posts'),
    db.prepare('DELETE FROM blog_articles'),
  ])
})

it('keeps follows private, idempotent across retries and tied to GitHub IDs', async () => {
  await saveProfile(db, author, {bio: 'Hello'})
  const expected = {following: true, followerCount: 1}
  expect(await Promise.all([follow(), follow()])).toEqual([expected, expected])
  expect(await followStatus(db, reader, author.id)).toEqual(expected)
  expect(await followStatus(db, null, author.id)).toEqual({...expected, following: false})
  expect(await isFollowing(db, {...other, login: reader.login}, author.id)).toBe(false)
  expect(await followingList(db, other, null)).toEqual({items: [], total: 0, next: null})
  await expect(profile(db, reader.id, null, null)).rejects.toMatchObject({status: 404})

  const renamed = {...author, login: 'newlogin'}
  await syncGithubProfile(db, renamed, github)
  expect(await list()).toEqual({items: [{...renamed, avatarUrl: github.avatarUrl}], total: 1, next: null})
  expect(await setFollowing(db, other, {authorId: author.id, following: true})).toEqual({
    following: true,
    followerCount: 2,
  })
  for (const state of await Promise.all([follow(author.id, false), follow(author.id, false)]))
    expect(state).toEqual({following: false, followerCount: 1})
  expect(await isFollowing(db, other, author.id)).toBe(true)
  expect(await list()).toEqual({items: [], total: 0, next: null})
})

it('rejects self-follows, malformed data, impersonation and accounts without public activity', async () => {
  await syncGithubProfile(db, author, github)
  await expect(follow()).rejects.toMatchObject({status: 404})
  await expect(follow(other.id)).rejects.toMatchObject({status: 404})
  await saveProfile(db, reader, {bio: 'Hello'})
  await saveProfile(db, author, {bio: 'Hello'})
  for (const authorId of [reader.id, undefined, null, 0, -1, '101', 1.5, Number.MAX_SAFE_INTEGER + 1])
    await expect(setFollowing(db, reader, {authorId, following: true})).rejects.toMatchObject({status: 400})
  for (const data of [{}, {following: 1}, {following: 'true'}, {following: true, followerId: other.id}])
    await expect(setFollowing(db, reader, {authorId: author.id, ...data})).rejects.toMatchObject({status: 400})
  expect(await followStatus(db, author, author.id)).toEqual({following: false, followerCount: 0})
})

it('permits following commenters and removing unavailable authors without leaking their GitHub data', async () => {
  const id = crypto.randomUUID()
  await db.batch([
    db
      .prepare(
        "INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at) VALUES (?, 103, 'other', 'Title', 'Body', 1)",
      )
      .bind(id),
    db
      .prepare(
        "INSERT INTO forum_comments(id, post_id, author_id, author_login, body, created_at) VALUES (?, ?, 101, 'writer', 'Reply', 2)",
      )
      .bind(crypto.randomUUID(), id),
  ])
  await follow()
  await setFollowing(db, other, {authorId: author.id, following: true})
  expect((await list()).items).toEqual([author])
  expect((await timeline()).items).toEqual([])
  await db.prepare('DELETE FROM forum_posts').run()
  await syncGithubProfile(db, author, github)
  await expect(follow()).rejects.toMatchObject({status: 404})
  expect((await list()).items).toEqual([{id: author.id, login: null}])
  expect(await follow(author.id, false)).toEqual({following: false, followerCount: 0})
  expect((await list()).items).toEqual([])
})

it('paginates a private author list across ties and changes between pages', async () => {
  const insert = db.prepare('INSERT INTO author_follows VALUES (102, ?, 1)')
  const authors = Array.from({length: 21}, (_, i) => 300 - i)
  await db.batch(authors.map(id => insert.bind(id)))
  const preview = await followingList(db, reader, null, 5)
  expect(preview.items.map(row => row.id)).toEqual(authors.slice(0, 5))
  expect(preview.total).toBe(21)
  const first = await list()
  expect(first.items.map(row => row.id)).toEqual(authors.slice(0, 20))
  expect(first.next).toBeTruthy()
  await saveProfile(db, author, {bio: 'Hello'})
  await follow()
  expect((await list()).items[0]).toEqual(author)
  expect(await list(first.next)).toEqual({items: [{id: authors[20], login: null}], total: 22, next: null})
  for (const value of ['', '1', '1:1:1', 'bad:1', '1:-1', '1:0', '1:1.5', '1:9007199254740992'])
    await expect(list(value)).rejects.toMatchObject({status: 400})
})

it('scopes mixed posts, topic counts, search and cursor pagination to the viewer’s followed authors', async () => {
  const ids = Array.from({length: 20}, () => crypto.randomUUID()).sort()
  const post = db.prepare(`
    INSERT INTO forum_posts(id, author_id, author_login, title, body, topic, created_at)
    VALUES (?, ?, 'writer', 'Title', 'Body', ?, ?)
  `)
  const article = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    VALUES (?, 27, 'https://blog.example/post', 101, 'old', 'Title', 'Journal', 'notes', 10)
  `)
  await db.batch([
    article.bind(ids[0]),
    post.bind(crypto.randomUUID(), reader.id, 'other', 12),
    post.bind(crypto.randomUUID(), other.id, 'web', 11),
  ])
  const scope = new URLSearchParams('scope=following')
  await expect(feed(db, scope, null)).rejects.toMatchObject({status: 401})
  await expect(feed(db, new URLSearchParams('scope=other'), reader)).rejects.toMatchObject({status: 400})
  expect(await timeline()).toEqual({items: [], topics: [], next: null})
  await follow()
  await db.batch(ids.map(id => post.bind(id, author.id, 'web', 10)))
  const first = await timeline()
  expect(first.items.map(row => row.id)).toEqual(ids.toReversed())
  expect(first.topics).toEqual([
    {topic: 'web', count: 20},
    {topic: 'notes', count: 1},
  ])
  expect(first.next).toBeTruthy()
  await post.bind(crypto.randomUUID(), author.id, 'new', 13).run()
  const last = await timeline('cursor=' + first.next)
  expect(last).toMatchObject({items: [{kind: 'article', id: ids[0]}], next: null, topics: []})
  expect((await timeline('kind=article&topic=notes&q=JOURNAL')).items).toEqual(last.items)
  expect((await timeline('kind=discussion&q=Journal')).items).toEqual([])
  expect((await timeline('topic=web')).next).toBeNull()
  expect(await feed(db, scope, other)).toEqual({items: [], topics: [], next: null})
  expect((await feed(db, new URLSearchParams('topic=other'), reader)).items).toHaveLength(1)
  await follow(author.id, false)
  expect(await timeline()).toEqual({items: [], topics: [], next: null})
})
