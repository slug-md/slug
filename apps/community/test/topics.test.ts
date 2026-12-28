import type {D1Database} from '@cloudflare/workers-types'
import type {GetServerSidePropsContext} from 'next'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {setFollowing} from '../worker/follows'
import {feed} from '../worker/forum'
import {profile, syncGithubProfile} from '../worker/profiles'
import {rendering, timeline as renderTimeline} from '../worker/render'
import {setTopicFollowing, topicInfo, topics} from '../worker/topics'
import {migrate} from './database'

let db: D1Database
let dispose: () => Promise<void>
const writer = {id: 10, login: 'writer'}
const reader = {id: 11, login: 'reader'}
const other = {id: 12, login: 'other'}

beforeAll(async () => {
  const proxy = await getPlatformProxy<{DB: D1Database}>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  db = proxy.env.DB
  dispose = proxy.dispose
  await migrate(db)
})

afterAll(async () => dispose?.())

beforeEach(async () => {
  await db.batch(
    ['topic_follows', 'author_follows', 'github_profiles', 'forum_posts', 'blog_articles'].map(table =>
      db.prepare('DELETE FROM ' + table),
    ),
  )
})

function discussion(topic: string, time: number, author = writer, id: string = crypto.randomUUID()) {
  return db
    .prepare(
      `
    INSERT INTO forum_posts(id, author_id, author_login, title, body, topic, created_at)
    VALUES (?, ?, ?, 'Discussion', 'Body', ?, ?)
  `,
    )
    .bind(id, author.id, author.login, topic, time)
}

function article(tags: string[], time: number, author = writer, id: string = crypto.randomUUID()) {
  const insert = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    VALUES (?, 27, ?, ?, ?, 'Article', 'Excerpt', ?, ?)
  `)
  const tag = db.prepare('INSERT INTO blog_article_topics (article_id, topic, position) VALUES (?, ?, ?)')
  return [
    insert.bind(id, 'https://blog.example/' + id, author.id, author.login, tags[0] ?? null, time),
    ...tags.slice(1).map((topic, i) => tag.bind(id, topic, i + 1)),
  ]
}

const follow = (topic: string, following = true) => setTopicFollowing(db, reader, {topic, following})
const timeline = (params = '') => feed(db, new URLSearchParams('scope=following&' + params), reader)
const list = (params = '', limit?: number) => topics(db, new URLSearchParams(params), reader, limit)
const empty = {items: [], total: 0, next: null}

it('suggests popular topics only on an empty unfiltered Following page', async () => {
  await db.batch([discussion('web', 10), ...article(['tools', 'web'], 20)])
  const load = (query = '', viewer: typeof reader | null = reader) =>
    rendering.run(
      {
        db,
        url: new URL('https://community.example/following' + query),
        session: {viewer, moderator: false, demo: false},
      },
      () => renderTimeline({res: {statusCode: 200}} as GetServerSidePropsContext, true),
    )
  expect(await load('', null)).toEqual({props: {session: {viewer: null, moderator: false, demo: false}, signIn: true}})
  expect(await load()).toMatchObject({
    props: {
      data: {items: []},
      suggestions: [
        {topic: 'web', count: 2},
        {topic: 'tools', count: 1},
      ],
    },
  })
  await follow('tools')
  expect(await load()).toMatchObject({
    props: {data: {items: [{kind: 'article'}]}, followed: {total: 1}, authors: {total: 0}, suggestions: []},
  })
  expect(await load('?kind=discussion')).toMatchObject({props: {data: {items: []}, suggestions: []}})
})

it('searches public topics by literal substring and paginates by popularity with a stable tie-break', async () => {
  expect(await list()).toEqual(empty)
  await db.batch([
    discussion('web', 10),
    ...article(['web', 'web-dev', 'tools'], 20),
    ...article(['other', 'web-dev'], 30),
    ...article([], 40),
  ])
  const directory = [
    {topic: 'web', count: 2, latest: 20, following: false},
    {topic: 'web-dev', count: 2, latest: 30, following: false},
    {topic: 'other', count: 1, latest: 30, following: false},
    {topic: 'tools', count: 1, latest: 20, following: false},
  ]
  expect(await topics(db, new URLSearchParams(), null)).toEqual({items: directory, next: null, total: 4})
  expect(await list('q=%23WeB')).toEqual({items: directory.slice(0, 2), next: null, total: 2})
  expect(await list('q=%25')).toEqual(empty)
  const first = await list('', 1)
  expect(first).toMatchObject({items: [directory[0]], total: 4})
  expect(first.next).toBeTruthy()
  const second = await list('cursor=' + first.next, 2)
  expect(second).toMatchObject({items: directory.slice(1, 3), total: 4})
  expect(second.next).toBeTruthy()
  expect(await list('cursor=' + second.next)).toEqual({items: [directory[3]], total: 4, next: null})
  expect(await list('cursor=0:zz')).toEqual({...empty, total: 4})
  for (const search of [
    'cursor=',
    'cursor=1',
    'cursor=1:bad!',
    'cursor=1:foo:bar',
    'cursor=1:',
    'cursor=-1:x',
    'cursor=9007199254740992:x',
    'scope=other',
    'q=' + 'a'.repeat(101),
  ])
    await expect(list(search)).rejects.toMatchObject({status: 400})
})

it('returns one active author per account across sources, ordered by most recent publication', async () => {
  await db.batch([
    ...Array.from({length: 6}, (_, n) => discussion('maps', n, {id: 100 + n, login: 'writer' + n})),
    discussion('maps', 10),
    ...article(['tools', 'maps'], 20, {...writer, login: 'renamed'}),
    ...article(['maps'], 30, other),
    discussion('unrelated', 40),
  ])
  const avatarUrl = 'https://avatars.githubusercontent.com/u/12'
  await syncGithubProfile(
    db,
    {...other, login: 'latest'},
    {name: null, bio: null, website: null, avatarUrl, observedAt: 100},
  )
  expect(await topicInfo(db, 'maps', null)).toEqual({
    topic: 'maps',
    count: 9,
    latest: 30,
    following: false,
    authors: [
      {id: other.id, login: 'latest', avatarUrl},
      {id: writer.id, login: 'renamed'},
      ...[5, 4, 3].map(n => ({id: 100 + n, login: 'writer' + n})),
    ],
  })
  await expect(topicInfo(db, 'missing', reader)).rejects.toMatchObject({status: 404})
})

it('keeps topic follows private and idempotent, including after a topic disappears', async () => {
  await db.batch([...article(['maps', 'river'], 10), discussion('maps', 20)])
  const scope = new URLSearchParams('scope=following')
  await expect(topics(db, scope, null)).rejects.toMatchObject({status: 401})
  await expect(follow('missing')).rejects.toMatchObject({status: 404})
  for (const data of [
    ...[undefined, null, 1, '', ' bad ', 'maps!', 'a'.repeat(31)].map(topic => ({topic, following: true})),
    {topic: 'maps'},
    {topic: 'maps', following: 'true'},
    {topic: 'maps', following: true, followerId: other.id},
  ])
    await expect(setTopicFollowing(db, reader, data)).rejects.toMatchObject({status: 400})
  expect(await Promise.all([follow('river'), follow('river')])).toEqual([{following: true}, {following: true}])
  expect(await list('scope=following')).toEqual({
    items: [{topic: 'river', count: 1, latest: 10, following: true}],
    total: 1,
    next: null,
  })
  expect((await list('q=river')).items[0].following).toBe(true)
  expect((await topicInfo(db, 'river', reader)).following).toBe(true)
  expect((await topicInfo(db, 'river', other)).following).toBe(false)
  expect((await topics(db, new URLSearchParams('q=river'), null)).items[0].following).toBe(false)
  expect(await topics(db, scope, other)).toEqual(empty)
  await expect(profile(db, reader.id, null, null)).rejects.toMatchObject({status: 404})
  await db.prepare('DELETE FROM blog_articles').run()
  expect(await list('scope=following')).toEqual({
    items: [{topic: 'river', count: 0, latest: null, following: true}],
    total: 1,
    next: null,
  })
  expect(await list('q=river')).toEqual(empty)
  await expect(topicInfo(db, 'river', reader)).rejects.toMatchObject({status: 404})
  await expect(follow('river')).rejects.toMatchObject({status: 404})
  for (const result of await Promise.all([follow('river', false), follow('river', false)]))
    expect(result.following).toBe(false)
  expect(await list('scope=following')).toEqual(empty)
})

it('matches secondary tags and scopes popular counts without mixing colliding IDs', async () => {
  const id = crypto.randomUUID()
  await db.batch([
    ...article(['tools', 'river', 'maps'], 10, writer, id),
    discussion('other', 10, writer, id),
    discussion('river', 20, other),
    ...article(['maps'], 30, other),
  ])
  const filtered = await feed(db, new URLSearchParams('topic=RIVER&kind=article'), null)
  expect(filtered.items).toMatchObject([{id, kind: 'article', topic: 'tools', topics: ['tools', 'river', 'maps']}])
  await follow('river')
  const result = await timeline()
  expect(result.items.map(row => row.kind)).toEqual(['discussion', 'article'])
  expect(result.topics).toEqual([
    {topic: 'river', count: 2},
    {topic: 'maps', count: 1},
    {topic: 'tools', count: 1},
  ])
  expect((await timeline('topic=other')).items).toEqual([])
  expect((await timeline('topic=maps&q=excerpt')).items).toEqual(filtered.items)
  expect((await timeline('kind=discussion&topic=tools')).items).toEqual([])
  expect((await feed(db, new URLSearchParams('scope=following'), other)).items).toEqual([])
  await follow('river', false)
  expect((await timeline()).items).toEqual([])
  await follow('other')
  expect((await timeline()).items).toMatchObject([{kind: 'discussion', id}])
})

it('deduplicates overlapping author and topic follows before cursor pagination', async () => {
  const id = crypto.randomUUID()
  await db.batch([
    ...Array.from({length: 19}, (_, n) => article(['first', 'second'], n + 1)).flat(),
    discussion('first', 0, writer, id),
    ...article(['first', 'second'], 0, writer, id),
    ...article([], -1),
  ])
  await setFollowing(db, reader, {authorId: writer.id, following: true})
  await follow('first')
  await follow('second')
  const first = await timeline()
  expect(new Set(first.items.map(row => row.id)).size).toBe(20)
  expect(first.items.at(-1)).toMatchObject({kind: 'discussion', id})
  expect(first.topics).toEqual([
    {topic: 'first', count: 21},
    {topic: 'second', count: 20},
  ])
  expect(first.next).toBeTruthy()
  const older = await timeline('cursor=' + first.next)
  expect(older.items).toMatchObject([
    {kind: 'article', id, topics: ['first', 'second']},
    {kind: 'article', topics: []},
  ])
  expect(older.next).toBeNull()
  expect(older.topics).toEqual([])
})
