import type {D1Database} from '@cloudflare/workers-types'
import {REACTION_CONTENTS, type ReactionContent} from '@slug/contract'
import {
  HttpError,
  type Discussion,
  type Engagement,
  type Feed,
  type Reply,
  type SavedEntry,
  type SavedFeed,
  type Thread,
  type Viewer,
} from '../src/model'
import {articleTopicsSql} from './topics'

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
  avatar_url?: string | null
  created_at: number
}

interface EntryRow extends AuthorRow {
  title: string
  excerpt: string
  topic: string | null
  bookmarked?: number
}

interface PostRow extends EntryRow {
  locked: number
  comment_count: number
  engagement: string
}

type FeedRow =
  | (PostRow & {kind: 'discussion'})
  | (EntryRow & {kind: 'article'; canonical_url: string; thread_url: string | null; has_body: number; topics: string})

// One indexed scan per subject returns at most nine groups, regardless of
// voter count. Only counts and the current viewer's selections leave D1.
function engagementColumn(subject: 'post' | 'comment', id: 'p.id' | 'c.id' | 'target.id') {
  return `(
    SELECT json_group_object(content, json_array(total, selected))
    FROM (
      SELECT content, count(*) AS total, max(user_id = ?) AS selected
      FROM ${subject}_engagement WHERE ${subject}_id = ${id} GROUP BY content
    )
  ) AS engagement`
}

function engagement(json: string, parentId: string | null = null): Engagement {
  const groups = JSON.parse(json) as Partial<Record<ReactionContent | 'UPVOTE', [number, number | null]>>
  const reactionGroups = REACTION_CONTENTS.flatMap(content => {
    const group = groups[content]
    return group ? [{content, reactors: {totalCount: group[0]}, viewerHasReacted: Boolean(group[1])}] : []
  })
  if (parentId) return {reactionGroups}
  return {reactionGroups, upvoteCount: groups.UPVOTE?.[0] ?? 0, viewerHasUpvoted: Boolean(groups.UPVOTE?.[1])}
}

const avatar = '(SELECT avatar_url FROM github_profiles WHERE author_id = p.author_id) AS avatar_url'
const articleTopics = `CASE WHEN p.kind = 'article' THEN ${articleTopicsSql('p.id')} END AS topics`
const stats = `
  ${avatar},
  (SELECT count(*) FROM forum_comments WHERE post_id = p.id) AS comment_count,
  ${engagementColumn('post', 'p.id')}`

function authorship(row: AuthorRow) {
  return {
    id: row.id,
    author: {id: row.author_id, login: row.author_login, ...(row.avatar_url && {avatarUrl: row.avatar_url})},
    createdAt: row.created_at,
  }
}

function entry(row: EntryRow) {
  return {
    ...authorship(row),
    title: row.title,
    excerpt: row.excerpt,
    topic: row.topic,
    ...(row.bookmarked && {bookmarked: true}),
  }
}

function discussion(row: PostRow): Discussion {
  return {
    ...entry(row),
    kind: 'discussion',
    locked: Boolean(row.locked),
    commentCount: row.comment_count,
    ...engagement(row.engagement),
  }
}

// Test membership before paging. Joining matching tags would return an
// article once per match, including when its author is also followed.
const followedTopics = 'SELECT topic FROM topic_follows WHERE follower_id = ?1'
const followedAuthors = 'SELECT author_id FROM author_follows WHERE follower_id = ?1'
const followedPosts = `(author_id IN (${followedAuthors}) OR topic IN (${followedTopics}))`
const taggedArticles = `SELECT article_id FROM blog_article_topics WHERE topic IN (${followedTopics})`
const followedArticles = `SELECT id FROM blog_articles WHERE author_id IN (${followedAuthors}) UNION ALL ${taggedArticles}`
const matchesSearch = 'instr(lower(title || char(10) || content || char(10) || author_login), lower(?)) > 0'

function feedFilters(params: URLSearchParams) {
  const kind = params.get('kind')
  if (kind !== null && kind !== 'discussion' && kind !== 'article') throw new HttpError(400, 'Unknown feed type.')
  const query = params.get('q')?.trim()
  if (query && (query.length > 100 || query.includes('\0')))
    throw new HttpError(400, 'Use up to 100 characters for search.')
  const after = params.get('cursor')
  return {kind, query, after: after === null ? null : cursor(after, true)}
}

export async function feed(db: D1Database, params: URLSearchParams, viewer: Viewer | null): Promise<Feed> {
  const scope = params.get('scope')
  const tag = topic(params.get('topic'))
  const {kind, query, after} = feedFilters(params)
  const where: string[] = []
  const args: (number | string)[] = []
  if (scope !== null) {
    if (scope !== 'following') throw new HttpError(400, 'Unknown feed scope.')
    if (!viewer) throw new HttpError(401, 'Sign in to see your Following feed.')
    where.push(`(${followedPosts} OR (kind = 'article' AND id IN (${taggedArticles})))`)
    args.push(viewer.id)
  }
  if (kind !== null) {
    where.push('kind = ?')
    args.push(kind)
  }
  if (tag) {
    where.push(
      "(topic = ? OR (kind = 'article' AND id IN (SELECT article_id FROM blog_article_topics WHERE topic = ?)))",
    )
    args.push(tag, tag)
  }
  if (query) {
    where.push(matchesSearch)
    args.push(query)
  }
  if (after !== null) {
    where.push('(created_at, id, kind) < (?, ?, ?)')
    args.push(...after)
  }
  // Limit the merged feed before collecting viewer state and per-post counts.
  const page = db.prepare(`
    WITH page AS (
      SELECT id, kind, title, author_id, author_login, topic, created_at, locked, canonical_url, thread_url, has_body,
             substr(content, 1, 240) AS excerpt
      FROM community_feed
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY created_at DESC, id DESC, kind DESC LIMIT ?
    )
    SELECT p.*, ${stats}, ${articleTopics},
      EXISTS (SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = p.kind AND entry_id = p.id) AS bookmarked
    FROM page p ORDER BY created_at DESC, id DESC, kind DESC
  `)
  // Count every tag of a matching article. Grouping each source separately
  // keeps the public counts on the two covering topic indexes.
  const popular = db.prepare(`
    SELECT topic, sum(n) AS count FROM (
      SELECT topic, count(*) AS n FROM forum_posts
      WHERE topic IS NOT NULL ${scope ? 'AND ' + followedPosts : ''} GROUP BY topic
      UNION ALL
      SELECT topic, count(*) FROM blog_article_topics
      ${scope ? 'WHERE article_id IN (' + followedArticles + ')' : ''} GROUP BY topic
    ) GROUP BY topic ORDER BY count DESC, topic LIMIT 8
  `)
  const entriesQuery = page.bind(...args, feedSize + 1, viewer?.id ?? null, viewer?.id ?? null)
  const topicsQuery = scope && viewer ? popular.bind(viewer.id) : popular
  const [entries, topics] = await db.batch(after ? [entriesQuery] : [entriesQuery, topicsQuery])
  const results = entries.results as FeedRow[]
  const last = results[feedSize - 1]
  return {
    items: results.slice(0, feedSize).map(row =>
      row.kind === 'article'
        ? {
            ...entry(row),
            kind: 'article',
            topics: JSON.parse(row.topics) as string[],
            canonicalUrl: row.canonical_url,
            ...(row.has_body && {readable: true}),
            ...(row.thread_url && {threadUrl: row.thread_url}),
          }
        : discussion(row),
    ),
    next: results.length > feedSize ? `${last.created_at}:${last.id}:${last.kind}` : null,
    topics: (topics?.results ?? []) as Feed['topics'],
  }
}

interface SavedRow extends EntryRow {
  kind: SavedEntry['kind']
  saved_at: number
  canonical_url: string | null
  has_body: number
  topics: string | null
}

export async function savedFeed(db: D1Database, params: URLSearchParams, viewer: Viewer): Promise<SavedFeed> {
  const {kind, query, after} = feedFilters(params)
  const list = params.get('list')
  const where = ['b.user_id = ?']
  const args: (number | string)[] = [viewer.id]
  if (list !== null) {
    if (!uuid.test(list)) throw new HttpError(404, 'Reading list not found.')
    where.push(`EXISTS (SELECT 1 FROM reading_list_items
      WHERE user_id = b.user_id AND list_id = ? AND kind = b.kind AND entry_id = b.entry_id)`)
    args.push(list)
  }
  if (kind) {
    where.push('b.kind = ?')
    args.push(kind)
  }
  if (query) {
    where.push(`EXISTS (SELECT 1 FROM community_feed WHERE id = b.entry_id AND kind = b.kind AND ${matchesSearch})`)
    args.push(query)
  }
  if (after) {
    where.push('(b.saved_at, b.entry_id, b.kind) < (?, ?, ?)')
    args.push(...after)
  }
  // Restrict both halves of the feed view to the page's IDs. A join alone
  // makes SQLite scan every discussion and article before matching bookmarks.
  const page = db.prepare(`
    WITH page AS MATERIALIZED (
      SELECT entry_id, kind, saved_at FROM bookmarks b
      WHERE ${where.join(' AND ')}
      ORDER BY saved_at DESC, entry_id DESC, kind DESC LIMIT ?
    )
    SELECT p.id, p.kind, p.author_id, p.author_login, p.created_at, p.title, substr(p.content, 1, 240) AS excerpt,
           p.topic, p.canonical_url, p.has_body, b.saved_at, ${avatar}, ${articleTopics}
    FROM page b JOIN community_feed p ON p.id = b.entry_id AND p.kind = b.kind
    WHERE p.id IN (SELECT entry_id FROM page)
    ORDER BY b.saved_at DESC, b.entry_id DESC, b.kind DESC
  `)
  const statements = [page.bind(...args, feedSize + 1)]
  if (list)
    statements.push(db.prepare('SELECT 1 FROM reading_lists WHERE user_id = ? AND id = ?').bind(viewer.id, list))
  const [entries, owned] = await db.batch(statements)
  if (owned && !owned.results.length) throw new HttpError(404, 'Reading list not found.')
  const results = entries.results as SavedRow[]
  const last = results[feedSize - 1]
  return {
    items: results.slice(0, feedSize).map(row => ({
      ...entry(row),
      kind: row.kind,
      bookmarked: true,
      savedAt: row.saved_at,
      canonicalUrl: row.canonical_url,
      readable: Boolean(row.has_body),
      topics: row.topics ? (JSON.parse(row.topics) as string[]) : row.topic ? [row.topic] : [],
    })),
    next: results.length > feedSize ? `${last.saved_at}:${last.id}:${last.kind}` : null,
  }
}

type ParentRow =
  | {parent_id: null; parent_author_id: null; parent_author_login: null}
  | {parent_id: string; parent_author_id: number; parent_author_login: string}

type CommentRow = AuthorRow &
  ParentRow & {
    body: string
    edited_at: number | null
    engagement: string
  }

const parentFields =
  'parent.id AS parent_id, parent.author_id AS parent_author_id, parent.author_login AS parent_author_login'

function parentOf(row: ParentRow): Reply['parent'] {
  return row.parent_id ? {id: row.parent_id, author: {id: row.parent_author_id, login: row.parent_author_login}} : null
}

export async function thread(
  db: D1Database,
  id: string,
  viewer: Viewer | null,
  after: string | null,
  focus: string | null = null,
): Promise<Thread> {
  let boundary = ''
  let args: (string | number)[] = []
  if (focus !== null) {
    if (after !== null || !uuid.test(focus)) throw new HttpError(400, 'Invalid comment link.')
    // Include the linked comment as the last row of its page, even when newer
    // comments have pushed it off the first page of the discussion.
    boundary = 'AND (c.created_at, c.id) <= (SELECT created_at, id FROM forum_comments WHERE post_id = ? AND id = ?)'
    args = [id, focus]
  } else if (after !== null) {
    boundary = 'AND (c.created_at, c.id) < (?, ?)'
    args = cursor(after, false)
  }
  const postQuery = db.prepare(
    `SELECT p.*, substr(p.body, 1, 240) AS excerpt, ${stats},
      EXISTS (SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = 'discussion' AND entry_id = p.id) AS bookmarked
     FROM forum_posts p WHERE p.id = ?`,
  )
  const replies = db.prepare(`
    SELECT c.id, c.author_id, c.author_login, c.body, c.created_at, c.edited_at, ${parentFields},
      (SELECT avatar_url FROM github_profiles WHERE author_id = c.author_id) AS avatar_url,
      ${engagementColumn('comment', 'c.id')}
    FROM forum_comments c
    LEFT JOIN forum_comments parent ON parent.id = c.parent_id AND parent.post_id = c.post_id
    WHERE c.post_id = ? ${boundary}
    ORDER BY c.created_at DESC, c.id DESC LIMIT ?
  `)
  const [posts, comments] = await db.batch([
    postQuery.bind(viewer?.id ?? null, viewer?.id ?? null, id),
    replies.bind(viewer?.id ?? null, id, ...args, commentSize + 1),
  ])
  const post = posts.results[0] as PostRow & {body: string; edited_at: number | null}
  if (!post) throw new HttpError(404, 'Discussion not found.')
  const rows = comments.results as CommentRow[]
  if (focus !== null && rows[0]?.id !== focus) throw new HttpError(404, 'Comment not found.')
  const last = rows[commentSize - 1]
  return {
    post: {...discussion(post), body: post.body, editedAt: post.edited_at},
    comments: rows
      .slice(0, commentSize)
      .reverse()
      .map(row => ({
        ...authorship(row),
        body: row.body,
        editedAt: row.edited_at,
        parent: parentOf(row),
        ...engagement(row.engagement, row.parent_id),
      })),
    next: rows.length > commentSize ? `${last.created_at}:${last.id}` : null,
  }
}

function postTitle(value: unknown) {
  const title = text(value, 'title', 160)
  if (/[\r\n]/.test(title)) throw new HttpError(400, 'Use a single line for the title.')
  return title
}

async function createPost(db: D1Database, viewer: Viewer, data: Record<string, unknown>) {
  if (data.kind !== undefined && data.kind !== 'discussion') throw new HttpError(400, 'Only discussions can be posted.')
  const id = crypto.randomUUID()
  const title = postTitle(data.title)
  const body = text(data.body, 'post', 32000)
  await db
    .prepare(
      'INSERT INTO forum_posts (id, author_id, author_login, title, body, topic, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(id, viewer.id, viewer.login, title, body, topic(data.topic), Date.now())
    .run()
  return {id}
}

async function createComment(
  db: D1Database,
  postId: string,
  viewer: Viewer,
  data: Record<string, unknown>,
): Promise<Reply> {
  const {parentId} = data
  if (parentId !== undefined && (typeof parentId !== 'string' || !uuid.test(parentId)))
    throw new HttpError(400, 'Invalid parent comment.')
  const id = crypto.randomUUID()
  const body = text(data.body, 'comment', 8000)
  const target = `
    SELECT p.id, p.locked, parent.created_at AS parent_created_at, ${parentFields}
    FROM forum_posts p
    LEFT JOIN forum_comments parent ON parent.id = ? AND parent.post_id = p.id
    WHERE p.id = ? AND (? IS NULL OR parent.id IS NOT NULL)
  `
  // Read the parent and insert in one transaction. Keep the reply after its
  // parent even if both are submitted in the same millisecond.
  const insert = db.prepare(`
    WITH target AS (${target})
    INSERT INTO forum_comments (id, post_id, author_id, author_login, body, created_at, parent_id)
    SELECT ?, id, ?, ?, ?, max(?, coalesce(parent_created_at + 1, 0)), parent_id FROM target WHERE locked = 0
    RETURNING created_at
  `)
  const args = [parentId ?? null, postId, parentId ?? null]
  const [check, result] = await db.batch([
    db.prepare(target).bind(...args),
    insert.bind(...args, id, viewer.id, viewer.login, body, Date.now()),
  ])
  const row = check.results[0] as ParentRow
  if (!row) throw new HttpError(404, 'Discussion or parent comment not found.')
  if (!result.results.length) throw new HttpError(403, 'Discussion is locked.')
  const {created_at} = result.results[0] as {created_at: number}
  return {
    id,
    body,
    createdAt: created_at,
    editedAt: null,
    parent: parentOf(row),
    author: viewer,
    ...engagement('{}', row.parent_id),
  }
}

function targetOf(postId: string, commentId?: string) {
  return commentId
    ? {
        sql: 'SELECT c.id, c.author_id, c.parent_id, p.locked FROM forum_comments c JOIN forum_posts p ON c.post_id = p.id WHERE p.id = ? AND c.id = ?',
        args: [postId, commentId],
      }
    : {sql: 'SELECT id, author_id, NULL AS parent_id, locked FROM forum_posts WHERE id = ?', args: [postId]}
}

async function setEngagement(
  db: D1Database,
  postId: string,
  viewer: Viewer,
  data: Record<string, unknown>,
  commentId?: string,
): Promise<Engagement> {
  const vote = data.action === 'upvote'
  const selected = vote ? data.upvoted : data.reacted
  if (typeof selected !== 'boolean') throw new HttpError(400, 'Invalid vote or reaction state.')
  if (!vote && !REACTION_CONTENTS.some(content => content === data.content))
    throw new HttpError(400, 'Unknown reaction.')
  const content = vote ? 'UPVOTE' : data.content
  const subject = commentId ? 'comment' : 'post'
  const {sql, args} = targetOf(postId, commentId)
  const allowed = `FROM target WHERE locked = 0${vote ? ' AND parent_id IS NULL' : ''}`
  const write = selected
    ? `INSERT INTO ${subject}_engagement (${subject}_id, content, user_id)
       SELECT id, ?, ? ${allowed} ON CONFLICT DO NOTHING`
    : `DELETE FROM ${subject}_engagement WHERE content = ? AND user_id = ? AND ${subject}_id IN (SELECT id ${allowed})`
  // Return the authoritative state from the same transaction as the write.
  // A retry with the same requested state changes no rows and still succeeds.
  const read = `SELECT locked, parent_id, ${engagementColumn(subject, 'target.id')} FROM target`
  const [, result] = await db.batch([
    db.prepare(`WITH target AS (${sql}) ${write}`).bind(...args, content, viewer.id),
    db.prepare(`WITH target AS (${sql}) ${read}`).bind(...args, viewer.id),
  ])
  const row = result.results[0] as {locked: number; parent_id: string | null; engagement: string}
  if (!row) throw new HttpError(404, 'Content not found.')
  if (row.locked) throw new HttpError(403, 'Discussion is locked.')
  if (vote && row.parent_id) throw new HttpError(400, 'Replies cannot be upvoted.')
  return engagement(row.engagement, row.parent_id)
}

async function edit(db: D1Database, postId: string, viewer: Viewer, data: Record<string, unknown>, commentId?: string) {
  const {editedAt} = data
  if (editedAt !== null && (typeof editedAt !== 'number' || !Number.isSafeInteger(editedAt) || editedAt < 0))
    throw new HttpError(400, 'Include the last seen edit time.')
  if (commentId && (data.title !== undefined || data.topic !== undefined))
    throw new HttpError(400, 'Comments have no title or topic.')
  const body = commentId ? text(data.body, 'comment', 8000) : text(data.body, 'post', 32000)
  const updates = ['body = ?', 'edited_at = max(?, coalesce(edited_at, created_at) + 1)']
  const values: (string | number | null)[] = [body, Date.now()]
  if (data.title !== undefined) {
    updates.push('title = ?')
    values.push(postTitle(data.title))
  }
  if (data.topic !== undefined) {
    updates.push('topic = ?')
    values.push(topic(data.topic))
  }

  // The nullable timestamp is a compare-and-swap version. Check the author,
  // lock and version in the UPDATE so only one editor of a given version wins.
  const {sql, args} = targetOf(postId, commentId)
  const update = db.prepare(`
    WITH target AS (${sql})
    UPDATE ${commentId ? 'forum_comments' : 'forum_posts'} SET ${updates.join(', ')}
    WHERE id IN (SELECT id FROM target WHERE author_id = ? AND locked = 0) AND edited_at IS ?
    RETURNING edited_at
  `)
  const [check, result] = await db.batch([
    db.prepare(sql).bind(...args),
    update.bind(...args, ...values, viewer.id, editedAt),
  ])
  const row = check.results[0] as {author_id: number; locked: number}
  if (!row) throw new HttpError(404, 'Content not found.')
  if (row.author_id !== viewer.id) throw new HttpError(403, 'Only the author can edit this content.')
  if (row.locked) throw new HttpError(403, 'Discussion is locked.')
  if (!result.results.length) throw new HttpError(409, 'This content has changed. Reload before editing again.')
  const {edited_at} = result.results[0] as {edited_at: number}
  return {editedAt: edited_at}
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
    (typeof commentId !== 'string' ||
      !uuid.test(commentId) ||
      (action !== 'react' && action !== 'upvote' && action !== 'delete' && action !== 'edit'))
  )
    throw new HttpError(400, 'Invalid comment target.')
  if (data.parentId !== undefined && action !== 'comment') throw new HttpError(400, 'Invalid parent comment.')
  if (action === 'comment') return createComment(db, postId, viewer, data)
  if (action === 'edit') return edit(db, postId, viewer, data, commentId)
  if (action === 'react' || action === 'upvote') return setEngagement(db, postId, viewer, data, commentId)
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
    if (data === null) return thread(db, id, viewer, searchParams.get('cursor'), searchParams.get('comment'))
    if (!viewer) throw new HttpError(401, 'Sign in to participate.')
    return mutate(db, id, viewer, data, moderatorIds.includes(viewer.id))
  }
  if (data !== null && pathname === '/api/posts') {
    if (!viewer) throw new HttpError(401, 'Sign in to participate.')
    return createPost(db, viewer, data)
  }
  throw new HttpError(404, 'Route not found.')
}
