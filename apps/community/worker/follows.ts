import type {D1Database} from '@cloudflare/workers-types'
import {HttpError, type FollowingList, type FollowStatus, type Viewer} from '../src/model'
import {publicLogin} from './profiles'

export async function isFollowing(db: D1Database, viewer: Viewer, authorId: number): Promise<boolean> {
  const query = db.prepare('SELECT 1 FROM author_follows WHERE follower_id = ? AND author_id = ?')
  return !!(await query.bind(viewer.id, authorId).first())
}

type StatusRow = {following: number | null; followerCount: number}

const statusQuery = `
  SELECT max(follower_id = ?1) AS following, count(*) AS followerCount
  FROM author_follows WHERE author_id = ?2
`

function status(row: StatusRow | null | undefined): FollowStatus {
  return {following: Boolean(row?.following), followerCount: row?.followerCount ?? 0}
}

export async function followStatus(db: D1Database, viewer: Viewer | null, authorId: number): Promise<FollowStatus> {
  const row = await db
    .prepare(statusQuery)
    .bind(viewer?.id ?? null, authorId)
    .first<StatusRow>()
  return status(row)
}

export async function setFollowing(
  db: D1Database,
  viewer: Viewer,
  data: Record<string, unknown>,
): Promise<FollowStatus> {
  const {authorId, following} = data
  if (
    Object.keys(data).some(key => key !== 'authorId' && key !== 'following') ||
    typeof authorId !== 'number' ||
    !Number.isSafeInteger(authorId) ||
    authorId <= 0 ||
    typeof following !== 'boolean'
  )
    throw new HttpError(400, 'Provide an author ID and a follow state.')
  if (authorId === viewer.id) throw new HttpError(400, 'You cannot follow yourself.')

  // Check visibility and return the new state in the same transaction.
  // Unfollowing still works after an author removes their last public post,
  // without revealing whether that account has remaining followers.
  const visible = publicLogin('?2') + ' IS NOT NULL'
  const insert = `
    INSERT INTO author_follows (follower_id, author_id, followed_at)
    SELECT ?1, ?2, ?3 WHERE ${visible} ON CONFLICT DO NOTHING
  `
  const write = following
    ? db.prepare(insert).bind(viewer.id, authorId, Date.now())
    : db.prepare('DELETE FROM author_follows WHERE follower_id = ? AND author_id = ?').bind(viewer.id, authorId)
  const [, result] = await db.batch([write, db.prepare(statusQuery + ' HAVING ' + visible).bind(viewer.id, authorId)])
  const row = result.results[0] as StatusRow | undefined
  if (!row && following) throw new HttpError(404, 'Profile not found.')
  return status(row)
}

function cursor(value: string) {
  const parts = value.split(':')
  if (parts.length !== 2 || !parts.every(part => /^[1-9]\d*$/.test(part) && Number.isSafeInteger(Number(part))))
    throw new HttpError(400, 'Invalid page cursor.')
  return parts.map(Number)
}

type AuthorRow = {id: number; followed_at: number; login: string | null; avatar_url: string | null}

export async function followingList(
  db: D1Database,
  viewer: Viewer,
  after: string | null,
  limit = 20,
): Promise<FollowingList> {
  const args = after === null ? [] : cursor(after)
  const page = db.prepare(`
    WITH page AS (
      SELECT f.author_id, f.followed_at, ${publicLogin('f.author_id')} AS login
      FROM author_follows f WHERE f.follower_id = ?
      ${after === null ? '' : 'AND (f.followed_at, f.author_id) < (?, ?)'}
      ORDER BY f.followed_at DESC, f.author_id DESC LIMIT ?
    )
    SELECT p.author_id AS id, p.followed_at, coalesce(g.author_login, p.login) AS login, g.avatar_url
    FROM page p LEFT JOIN github_profiles g ON g.author_id = p.author_id AND p.login IS NOT NULL
    ORDER BY p.followed_at DESC, p.author_id DESC
  `)
  const count = db.prepare('SELECT count(*) AS total FROM author_follows WHERE follower_id = ?')
  const [authors, totals] = await db.batch([page.bind(viewer.id, ...args, limit + 1), count.bind(viewer.id)])
  const rows = authors.results as AuthorRow[]
  const last = rows[limit - 1]
  return {
    items: rows
      .slice(0, limit)
      .map(({id, login, avatar_url}) => ({id, login, ...(avatar_url && {avatarUrl: avatar_url})})),
    next: rows.length > limit ? `${last.followed_at}:${last.id}` : null,
    total: (totals.results[0] as {total: number}).total,
  }
}
