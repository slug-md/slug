import type {D1Database} from '@cloudflare/workers-types'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {bookmarkDetails, changeBookmarks, listOverview} from '../worker/bookmarks'
import {migrate} from './database'

let db: D1Database
let dispose: () => Promise<void>
const reader = {id: 101, login: 'reader'}
const other = {id: 102, login: 'other'}
const id = crypto.randomUUID()
const article = {kind: 'article', id}
const discussion = {kind: 'discussion', id}
const change = (data: Record<string, unknown>) => changeBookmarks(db, reader, data)
const details = (post = article) => bookmarkDetails(db, reader, post.kind, post.id)
const save = (saved = true) => change({action: 'save', ...article, saved})
const membership = (listId: string, included = true) => change({action: 'membership', ...article, listId, included})
const create = async (name: string, post?: typeof article) => (await change({action: 'create', name, ...post})).listId!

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
    db.prepare('DELETE FROM reading_lists'),
    db.prepare('DELETE FROM forum_posts'),
    db.prepare('DELETE FROM blog_articles'),
    db
      .prepare(
        `
      INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at)
      VALUES (?, 103, 'writer', 'Title', 'Body', 1)
    `,
      )
      .bind(id),
    db
      .prepare(
        `
      INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, created_at)
      VALUES (?, 27, 'https://blog.example/post', 103, 'writer', 'Title', 'Journal', 1)
    `,
      )
      .bind(id),
  ])
})

it('retries saves and memberships without changing order, and unsaves across all lists', async () => {
  expect(await details()).toEqual({total: 0, lists: [], saved: false, listIds: []})
  await Promise.all([save(), save()])
  await db.prepare('UPDATE bookmarks SET saved_at = 42').run()
  const notes = await create('Notes', article)
  const later = await create('Later')
  await Promise.all([save(), membership(later), membership(later)])
  expect(await db.prepare('SELECT saved_at FROM bookmarks').first('saved_at')).toBe(42)
  expect(await details()).toEqual({
    total: 1,
    lists: [
      {id: later, name: 'Later', count: 1},
      {id: notes, name: 'Notes', count: 1},
    ],
    saved: true,
    listIds: [later, notes].sort(),
  })
  await Promise.all([membership(notes, false), membership(notes, false)])
  await change({action: 'delete', listId: later})
  expect(await details()).toEqual({
    total: 1,
    lists: [{id: notes, name: 'Notes', count: 0}],
    saved: true,
    listIds: [],
  })
  await membership(notes)
  await membership(await create('Another'))
  await Promise.all([save(false), save(false)])
  expect(await details()).toMatchObject({total: 0, lists: [{count: 0}, {count: 0}], saved: false, listIds: []})
  await membership(notes)
  expect(await details()).toMatchObject({total: 1, saved: true, listIds: [notes]})
})

it('scopes all reads and writes to the GitHub ID, even with a known foreign list ID', async () => {
  const listId = await create('Private', article)
  const stranger = {...other, login: reader.login}
  expect(await bookmarkDetails(db, stranger, article.kind, id)).toEqual({
    total: 0,
    lists: [],
    saved: false,
    listIds: [],
  })
  for (const data of [
    {action: 'rename', listId, name: 'Other'},
    {action: 'delete', listId},
    {action: 'membership', listId, ...article, included: true},
    {action: 'membership', listId, ...article, included: false},
  ])
    await expect(changeBookmarks(db, stranger, data)).rejects.toMatchObject({status: 404})
  expect(await listOverview(db, other)).toEqual({total: 0, lists: []})
  await changeBookmarks(db, other, {action: 'create', name: 'Private', ...article})
  await changeBookmarks(db, other, {action: 'save', ...article, saved: false})
  expect(await listOverview(db, {...reader, login: 'renamed'})).toEqual({
    total: 1,
    lists: [{id: listId, name: 'Private', count: 1}],
  })
})

it('prunes every reader’s bookmarks and memberships on unpublish or delete, even when IDs collide', async () => {
  const listId = await create('Reading', discussion)
  await membership(listId)
  await changeBookmarks(db, other, {action: 'save', ...article, saved: true})
  expect(await listOverview(db, reader)).toMatchObject({total: 2, lists: [{count: 2}]})
  await db.prepare('DELETE FROM blog_articles').run()
  expect(await listOverview(db, other)).toEqual({total: 0, lists: []})
  await expect(details()).rejects.toMatchObject({status: 404})
  await expect(save()).rejects.toMatchObject({status: 404})
  await expect(membership(listId)).rejects.toMatchObject({status: 404})
  await expect(create('Missing', article)).rejects.toMatchObject({status: 404})
  expect(await details(discussion)).toEqual({
    total: 1,
    lists: [{id: listId, name: 'Reading', count: 1}],
    saved: true,
    listIds: [listId],
  })
  await db.prepare('DELETE FROM forum_posts').run()
  expect(await listOverview(db, reader)).toEqual({total: 0, lists: [{id: listId, name: 'Reading', count: 0}]})
})

it('cannot resurrect an unpublished article when a membership write races with its removal', async () => {
  const listId = await create('Reading')
  const [add, remove] = await Promise.allSettled([membership(listId), db.prepare('DELETE FROM blog_articles').run()])
  expect(remove.status).toBe('fulfilled')
  if (add.status === 'rejected') expect(add.reason).toMatchObject({status: 404})
  expect(await listOverview(db, reader)).toEqual({total: 0, lists: [{id: listId, name: 'Reading', count: 0}]})
})

it('validates action fields, UUIDs and one-line list names before writing', async () => {
  for (const data of [
    {},
    {action: 'save', ...article, saved: 'true'},
    {action: 'save', ...article, saved: true, userId: other.id},
    {action: 'save', kind: 'comment', id, saved: true},
    {action: 'membership', ...article, listId: id, included: 1},
    {action: 'membership', ...article, listId: 'bad', included: true},
    {action: 'create', name: 'Half', kind: 'article'},
    {action: 'create', name: 'Half', id},
    {action: 'create', name: 'Invalid', ...article, id: 'bad'},
    {action: 'rename', listId: id, name: 'Valid', ...article},
    {action: 'delete', listId: id, user_id: other.id},
  ])
    await expect(change(data)).rejects.toMatchObject({status: 400})
  for (const name of [null, 1, '  ', 'Line\nbreak', 'Nul\0', '📚'.repeat(61)])
    await expect(change({action: 'create', name})).rejects.toMatchObject({status: 400})
  await expect(bookmarkDetails(db, reader, 'article', 'bad')).rejects.toMatchObject({status: 400})
  expect(await listOverview(db, reader)).toEqual({total: 0, lists: []})
  await create('📚'.repeat(60))
})

it('normalizes list names and rejects conflicts without partially adding an entry', async () => {
  const listId = await create('  Cafe\u0301 ')
  await expect(create('CAFÉ', article)).rejects.toMatchObject({status: 409})
  const next = await create('Next')
  await expect(change({action: 'rename', listId, name: 'next'})).rejects.toMatchObject({status: 409})
  expect(await listOverview(db, reader)).toEqual({
    total: 0,
    lists: [
      {id: listId, name: 'Café', count: 0},
      {id: next, name: 'Next', count: 0},
    ],
  })
  await change({action: 'rename', listId, name: '  CAFÉ '})
  expect((await listOverview(db, reader)).lists[0].name).toBe('CAFÉ')
})

it('enforces the 50-list limit atomically across concurrent requests', async () => {
  const insert = db.prepare(
    'INSERT INTO reading_lists(user_id, id, name, name_key, created_at) VALUES (?, ?, ?3, ?3, 1)',
  )
  await db.batch(Array.from({length: 49}, (_, i) => insert.bind(reader.id, crypto.randomUUID(), String(i))))
  const outcomes = await Promise.allSettled([create('A', article), create('B', discussion)])
  expect(outcomes.filter(result => result.status === 'rejected')).toMatchObject([{reason: {status: 409}}])
  const overview = await listOverview(db, reader)
  expect(overview.lists).toHaveLength(50)
  expect(overview.total).toBe(1)
  await expect(changeBookmarks(db, other, {action: 'create', name: 'A'})).resolves.toMatchObject({ok: true})
})
