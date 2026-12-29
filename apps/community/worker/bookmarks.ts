import type {D1Database, D1Result} from '@cloudflare/workers-types'
import {HttpError, type BookmarkDetails, type ListOverview, type ReadingList, type Viewer} from '../src/model'
import {savedFeed, uuid} from './forum'

function overviewQueries(db: D1Database, user: number) {
  const count = db.prepare('SELECT count(*) AS total FROM bookmarks WHERE user_id = ?')
  const lists = db.prepare(`
    SELECT l.id, l.name, (
      SELECT count(*) FROM reading_list_items i WHERE i.user_id = l.user_id AND i.list_id = l.id
    ) AS count
    FROM reading_lists l WHERE l.user_id = ? ORDER BY name_key
  `)
  return [count.bind(user), lists.bind(user)]
}

function overview([count, lists]: D1Result[]): ListOverview {
  return {total: (count.results[0] as {total: number}).total, lists: lists.results as ReadingList[]}
}

export async function listOverview(db: D1Database, viewer: Viewer): Promise<ListOverview> {
  return overview(await db.batch(overviewQueries(db, viewer.id)))
}

export async function getLibrary(db: D1Database, params: URLSearchParams, viewer: Viewer) {
  const [feed, overview] = await Promise.all([savedFeed(db, params, viewer), listOverview(db, viewer)])
  return {...feed, ...overview}
}

function entry(kind: unknown, id: unknown) {
  if ((kind !== 'discussion' && kind !== 'article') || typeof id !== 'string' || !uuid.test(id))
    throw new HttpError(400, 'Provide a valid article or discussion ID.')
  return {kind, id}
}

type Target = ReturnType<typeof entry>

export async function bookmarkDetails(
  db: D1Database,
  viewer: Viewer,
  kind: string,
  id: string,
): Promise<BookmarkDetails> {
  entry(kind, id)
  const status = db.prepare(`
    SELECT EXISTS(SELECT 1 FROM bookmarks WHERE user_id = ?1 AND kind = ?2 AND entry_id = ?3) AS saved
    WHERE EXISTS(SELECT 1 FROM community_feed WHERE kind = ?2 AND id = ?3)
  `)
  const memberships = db.prepare(`
    SELECT list_id FROM reading_list_items WHERE user_id = ? AND kind = ? AND entry_id = ? ORDER BY list_id
  `)
  const [count, lists, state, items] = await db.batch([
    ...overviewQueries(db, viewer.id),
    status.bind(viewer.id, kind, id),
    memberships.bind(viewer.id, kind, id),
  ])
  const row = state.results[0] as {saved: number} | undefined
  if (!row) throw new HttpError(404, 'Post not found.')
  const listIds = (items.results as {list_id: string}[]).map(item => item.list_id)
  return {...overview([count, lists]), saved: Boolean(row.saved), listIds}
}

function fields(data: Record<string, unknown>, ...keys: string[]) {
  if (Object.keys(data).some(key => key !== 'action' && !keys.includes(key)))
    throw new HttpError(400, 'Unexpected bookmark field.')
}

function listName(value: unknown) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : ''
  if (!name || Array.from(name).length > 60 || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name))
    throw new HttpError(400, 'Enter a list name of up to 60 characters on one line.')
  return name
}

function listId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new HttpError(400, 'Invalid reading list ID.')
  return value
}

function findList(db: D1Database, user: number, list: string) {
  return db.prepare('SELECT 1 FROM reading_lists WHERE user_id = ? AND id = ?').bind(user, list)
}

function findPost(db: D1Database, post: Target) {
  return db.prepare('SELECT 1 FROM community_feed WHERE kind = ? AND id = ?').bind(post.kind, post.id)
}

// Run in a single D1 batch, including any list creation. A stale post or
// missing/foreign list must never leave behind an unfiled bookmark.
function save(db: D1Database, user: number, post: Target, list: string | null) {
  const insert = db.prepare(`
    INSERT INTO bookmarks(user_id, kind, entry_id, saved_at)
    SELECT ?1, ?2, ?3, ?4
    WHERE EXISTS(SELECT 1 FROM community_feed WHERE kind = ?2 AND id = ?3)
      AND (?5 IS NULL OR EXISTS(SELECT 1 FROM reading_lists WHERE user_id = ?1 AND id = ?5))
    ON CONFLICT DO NOTHING
  `)
  const bookmark = insert.bind(user, post.kind, post.id, Date.now(), list)
  if (!list) return [bookmark]
  const add = db.prepare(`
    INSERT INTO reading_list_items(user_id, list_id, kind, entry_id)
    SELECT b.user_id, l.id, b.kind, b.entry_id
    FROM bookmarks b JOIN reading_lists l ON l.user_id = b.user_id
    WHERE b.user_id = ? AND b.kind = ? AND b.entry_id = ? AND l.id = ?
    ON CONFLICT DO NOTHING
  `)
  return [bookmark, add.bind(user, post.kind, post.id, list)]
}

async function setSaved(db: D1Database, user: number, post: Target, list: string | null, include: unknown) {
  if (typeof include !== 'boolean') throw new HttpError(400, 'Provide a bookmark state.')
  if (include) {
    const [source, owner] = await db.batch([
      findPost(db, post),
      ...(list ? [findList(db, user, list)] : []),
      ...save(db, user, post, list),
    ])
    if (!source.results.length) throw new HttpError(404, 'Post not found.')
    if (list && !owner.results.length) throw new HttpError(404, 'Reading list not found.')
  } else if (list) {
    const remove = db.prepare(
      'DELETE FROM reading_list_items WHERE user_id = ? AND kind = ? AND entry_id = ? AND list_id = ?',
    )
    const [owner] = await db.batch([findList(db, user, list), remove.bind(user, post.kind, post.id, list)])
    if (!owner.results.length) throw new HttpError(404, 'Reading list not found.')
  } else {
    const remove = db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND kind = ? AND entry_id = ?')
    await remove.bind(user, post.kind, post.id).run()
  }
}

async function createList(db: D1Database, user: number, name: string, post: Target | null) {
  const list = crypto.randomUUID()
  const insert = db.prepare(`
    INSERT INTO reading_lists(user_id, id, name, name_key, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5
    WHERE (SELECT count(*) FROM reading_lists WHERE user_id = ?1) < 50
      AND (?6 IS NULL OR EXISTS(SELECT 1 FROM community_feed WHERE kind = ?6 AND id = ?7))
    ON CONFLICT(user_id, name_key) DO NOTHING
  `)
  const [existing, created, source] = await db.batch([
    db.prepare('SELECT 1 FROM reading_lists WHERE user_id = ? AND name_key = ?').bind(user, name.toLowerCase()),
    insert.bind(user, list, name, name.toLowerCase(), Date.now(), post?.kind ?? null, post?.id ?? null),
    ...(post ? [findPost(db, post), ...save(db, user, post, list)] : []),
  ])
  if (post && !source.results.length) throw new HttpError(404, 'Post not found.')
  if (existing.results.length) throw new HttpError(409, 'A list with that name already exists.')
  if (!created.meta.changes) throw new HttpError(409, 'You can have up to 50 reading lists.')
  return list
}

export async function changeBookmarks(
  db: D1Database,
  viewer: Viewer,
  data: Record<string, unknown>,
): Promise<{ok: true; listId?: string}> {
  const user = viewer.id
  const {action} = data
  if (action === 'save') {
    fields(data, 'kind', 'id', 'saved')
    await setSaved(db, user, entry(data.kind, data.id), null, data.saved)
  } else if (action === 'membership') {
    fields(data, 'kind', 'id', 'listId', 'included')
    await setSaved(db, user, entry(data.kind, data.id), listId(data.listId), data.included)
  } else if (action === 'create') {
    fields(data, 'name', 'kind', 'id')
    const post = 'kind' in data || 'id' in data ? entry(data.kind, data.id) : null
    return {ok: true, listId: await createList(db, user, listName(data.name), post)}
  } else if (action === 'rename') {
    fields(data, 'listId', 'name')
    const list = listId(data.listId)
    const name = listName(data.name)
    const rename = db.prepare('UPDATE OR IGNORE reading_lists SET name = ?, name_key = ? WHERE user_id = ? AND id = ?')
    const [owner, update] = await db.batch([
      findList(db, user, list),
      rename.bind(name, name.toLowerCase(), user, list),
    ])
    if (!owner.results.length) throw new HttpError(404, 'Reading list not found.')
    if (!update.meta.changes) throw new HttpError(409, 'A list with that name already exists.')
  } else if (action === 'delete') {
    fields(data, 'listId')
    const remove = db.prepare('DELETE FROM reading_lists WHERE user_id = ? AND id = ?')
    const result = await remove.bind(user, listId(data.listId)).run()
    if (!result.meta.changes) throw new HttpError(404, 'Reading list not found.')
  } else throw new HttpError(400, 'Invalid bookmark action.')
  return {ok: true}
}
