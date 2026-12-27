import type {D1Database} from '@cloudflare/workers-types'
import {HttpError, type Discussion, type Feed, type Thread, type Viewer} from '../src/model'

export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const feedSize = 20
const commentSize = 30

function topic(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,30}$/.test(value.trim().toLowerCase()))
    throw new HttpError(400, 'Use up to 30 letters, numbers or hyphens for the topic.')
  return value.trim().toLowerCase()
}

function text(value: unknown, field: string, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0'))
    throw new HttpError(400, `Enter a ${field} of up to ${limit} characters.`)
  return value.trim()
}

// An article and a discussion are from independent tables, so use kind to break
// ties even when an import happens to reuse a discussion's timestamp and ID.
function cursor(raw: string, feed: boolean) {
  const parts = raw.split(':')
  const [time, id, kind] = parts
  if (
    !/^-?\d+$/.test(time) ||
    !Number.isSafeInteger(Number(time)) ||
    !uuid.test(id) ||
    (feed ? parts.length !== 3 || (kind !== 'article' && kind !== 'discussion') : parts.length !== 2)
  )
    throw new HttpError(400, 'Invalid page cursor.')
  return feed ? [Number(time), id, kind] : [Number(time), id]
}

interface AuthorRow {
  id: string
  author_id: number
  author_login: string
  created_at: number
}

interface EntryRow extends AuthorRow {
  title: string
  excerpt: string
  topic: string | null
}

interface PostRow extends EntryRow {
  locked: number
  comment_count: number
  like_count: number
  liked: number
}

type FeedRow = (PostRow & {kind: 'discussion'}) | (EntryRow & {kind: 'article'; canonical_url: string})

const stats = `
  (SELECT count(*) FROM forum_comments WHERE post_id = p.id) AS comment_count,
  (SELECT count(*) FROM post_likes WHERE post_id = p.id) AS like_count,
  EXISTS(SELECT 1 FROM post_likes WHERE post_id = p.id AND user_id = ?) AS liked`

function authorship(row: AuthorRow) {
  return {id: row.id, author: {id: row.author_id, login: row.author_login}, createdAt: row.created_at}
}

function entry(row: EntryRow) {
  return {...authorship(row), title: row.title, excerpt: row.excerpt, topic: row.topic}
}

function discussion(row: PostRow): Discussion {
  return {
    ...entry(row),
    kind: 'discussion',
    locked: Boolean(row.locked),
    commentCount: row.comment_count,
    likeCount: row.like_count,
    liked: Boolean(row.liked),
  }
}

export async function feed(db: D1Database, params: URLSearchParams, viewer: Viewer | null): Promise<Feed> {
  const kind = params.get('kind')
  const tag = topic(params.get('topic'))
  const query = params.get('q')?.trim()
  const after = params.get('cursor')
  const where: string[] = []
  const args: (number | string)[] = []
  if (kind !== null) {
    if (kind !== 'discussion' && kind !== 'article') throw new HttpError(400, 'Unknown feed type.')
    where.push('kind = ?')
    args.push(kind)
  }
  if (tag) {
    where.push('topic = ?')
    args.push(tag)
  }
  if (query) {
    if (query.length > 100) throw new HttpError(400, 'Use up to 100 characters for search.')
    where.push('instr(lower(title || char(10) || content || char(10) || author_login), lower(?)) > 0')
    args.push(query)
  }
  if (after !== null) {
    where.push('(created_at, id, kind) < (?, ?, ?)')
    args.push(...cursor(after, true))
  }
  // Limit the merged feed before collecting viewer state and per-post counts.
  const page = db.prepare(`
    WITH page AS (
      SELECT id, kind, title, author_id, author_login, topic, created_at, locked, canonical_url,
             substr(content, 1, 240) AS excerpt
      FROM community_feed
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY created_at DESC, id DESC, kind DESC LIMIT ?
    )
    SELECT p.*, ${stats} FROM page p ORDER BY created_at DESC, id DESC, kind DESC
  `)
  const popular = db.prepare(`
    SELECT topic, sum(n) AS count FROM (
      SELECT topic, count(*) AS n FROM forum_posts WHERE topic IS NOT NULL GROUP BY topic
      UNION ALL
      SELECT topic, count(*) FROM blog_articles WHERE topic IS NOT NULL GROUP BY topic
    ) GROUP BY topic ORDER BY count DESC, topic LIMIT 8
  `)
  const entriesQuery = page.bind(...args, feedSize + 1, viewer?.id ?? null)
  const [entries, topics] = await db.batch(after ? [entriesQuery] : [entriesQuery, popular])
  const results = entries.results as FeedRow[]
  const last = results[feedSize - 1]
  return {
    items: results
      .slice(0, feedSize)
      .map(row =>
        row.kind === 'article' ? {...entry(row), kind: 'article', canonicalUrl: row.canonical_url} : discussion(row),
      ),
    next: results.length > feedSize ? `${last.created_at}:${last.id}:${last.kind}` : null,
    topics: (topics?.results ?? []) as Feed['topics'],
  }
}

export async function thread(db: D1Database, id: string, viewer: Viewer | null, after: string | null): Promise<Thread> {
  const args = after === null ? [] : cursor(after, false)
  const postQuery = db.prepare(
    `SELECT p.*, substr(p.body, 1, 240) AS excerpt, ${stats} FROM forum_posts p WHERE p.id = ?`,
  )
  const replies = db.prepare(`
    SELECT c.*,
      (SELECT count(*) FROM comment_likes WHERE comment_id = c.id) AS like_count,
      EXISTS(SELECT 1 FROM comment_likes WHERE comment_id = c.id AND user_id = ?) AS liked
    FROM forum_comments c
    WHERE post_id = ? ${after === null ? '' : 'AND (created_at, id) < (?, ?)'}
    ORDER BY created_at DESC, id DESC LIMIT ?
  `)
  const [posts, comments] = await db.batch([
    postQuery.bind(viewer?.id ?? null, id),
    replies.bind(viewer?.id ?? null, id, ...args, commentSize + 1),
  ])
  const post = posts.results[0] as PostRow & {body: string}
  if (!post) throw new HttpError(404, 'Discussion not found.')
  const rows = comments.results as (AuthorRow & {body: string; like_count: number; liked: number})[]
  const last = rows[commentSize - 1]
  return {
    post: {...discussion(post), body: post.body},
    comments: rows
      .slice(0, commentSize)
      .reverse()
      .map(row => ({
        ...authorship(row),
        body: row.body,
        likeCount: row.like_count,
        liked: Boolean(row.liked),
      })),
    next: rows.length > commentSize ? `${last.created_at}:${last.id}` : null,
  }
}

async function createPost(db: D1Database, viewer: Viewer, data: Record<string, unknown>) {
  if (data.kind !== undefined && data.kind !== 'discussion') throw new HttpError(400, 'Only discussions can be posted.')
  const id = crypto.randomUUID()
  const title = text(data.title, 'title', 160)
  if (/[\r\n]/.test(title)) throw new HttpError(400, 'Use a single line for the title.')
  const body = text(data.body, 'post', 32000)
  await db
    .prepare(
      'INSERT INTO forum_posts (id, author_id, author_login, title, body, topic, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(id, viewer.id, viewer.login, title, body, topic(data.topic), Date.now())
    .run()
  return {id}
}

async function mutate(
  db: D1Database,
  postId: string,
  viewer: Viewer,
  data: Record<string, unknown>,
  moderator: boolean,
) {
  const {action, commentId} = data
  if (
    commentId !== undefined &&
    (typeof commentId !== 'string' || !uuid.test(commentId) || (action !== 'like' && action !== 'delete'))
  )
    throw new HttpError(400, 'Invalid comment target.')
  if (action === 'comment') {
    const id = crypto.randomUUID()
    const body = text(data.body, 'comment', 8000)
    const createdAt = Date.now()
    const insert = db.prepare(`
      INSERT INTO forum_comments (id, post_id, author_id, author_login, body, created_at)
      SELECT ?, id, ?, ?, ?, ? FROM forum_posts WHERE id = ? AND locked = 0
    `)
    const result = await insert.bind(id, viewer.id, viewer.login, body, createdAt, postId).run()
    if (!result.meta.changes) throw new HttpError(403, 'Discussion is locked or unavailable.')
    return {id, body, createdAt, author: viewer, liked: false, likeCount: 0}
  }
  if (action === 'lock') {
    if (!moderator) throw new HttpError(403, 'Only moderators can lock a discussion.')
    if (typeof data.locked !== 'boolean') throw new HttpError(400, 'Invalid lock state.')
    const result = await db
      .prepare('UPDATE forum_posts SET locked = ? WHERE id = ?')
      .bind(Number(data.locked), postId)
      .run()
    if (!result.meta.changes) throw new HttpError(404, 'Discussion not found.')
  } else if (action === 'delete') {
    const target = commentId ? 'forum_comments WHERE post_id = ? AND id = ?' : 'forum_posts WHERE id = ?'
    const args = commentId ? [postId, commentId] : [postId]
    const result = await db
      .prepare(`DELETE FROM ${target} AND (author_id = ? OR ?)`)
      .bind(...args, viewer.id, Number(moderator))
      .run()
    if (!result.meta.changes) throw new HttpError(403, 'Content unavailable or deletion not allowed.')
  } else if (action === 'like') {
    if (typeof data.liked !== 'boolean') throw new HttpError(400, 'Invalid like state.')
    const table = commentId ? 'comment_likes' : 'post_likes'
    const key = commentId ? 'comment_id' : 'post_id'
    const target = commentId
      ? 'SELECT c.id, p.locked FROM forum_comments c JOIN forum_posts p ON c.post_id = p.id WHERE p.id = ? AND c.id = ?'
      : 'SELECT id, locked FROM forum_posts WHERE id = ?'
    const args = commentId ? [postId, commentId] : [postId]
    // Check the target in the same transaction to distinguish an idempotent
    // write from a blocked one, even if a moderator is locking it concurrently.
    const write = data.liked
      ? `INSERT OR IGNORE INTO ${table} (${key}, user_id) SELECT id, ? FROM target WHERE locked = 0`
      : `DELETE FROM ${table} WHERE user_id = ? AND ${key} IN (SELECT id FROM target WHERE locked = 0)`
    const [check] = await db.batch<{locked: number}>([
      db.prepare(target).bind(...args),
      db.prepare(`WITH target AS (${target}) ${write}`).bind(...args, viewer.id),
    ])
    if (!check.results.length) throw new HttpError(404, 'Content not found.')
    if (check.results[0].locked) throw new HttpError(403, 'Discussion is locked.')
  } else throw new HttpError(400, 'Unknown action.')
  return {ok: true}
}

export async function forum(
  db: D1Database,
  url: URL,
  viewer: Viewer | null,
  data: Record<string, unknown> | null,
  moderatorIds: number[],
) {
  const {pathname, searchParams} = url
  if (data === null && pathname === '/api/feed') return feed(db, searchParams, viewer)
  const id = /^\/api\/posts\/([^/]+)$/.exec(pathname)?.[1]
  if (id && uuid.test(id)) {
    if (data === null) return thread(db, id, viewer, searchParams.get('cursor'))
    if (!viewer) throw new HttpError(401, 'Sign in to participate.')
    return mutate(db, id, viewer, data, moderatorIds.includes(viewer.id))
  }
  if (data !== null && pathname === '/api/posts') {
    if (!viewer) throw new HttpError(401, 'Sign in to participate.')
    return createPost(db, viewer, data)
  }
  throw new HttpError(404, 'Route not found.')
}
