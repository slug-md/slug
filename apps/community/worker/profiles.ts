import type {D1Database} from '@cloudflare/workers-types'
import {HttpError, type Activity, type GitHubProfile, type Profile, type Viewer} from '../src/model'
import {uuid} from './forum'

const pageSize = 20

function cursor(value: string) {
  const parts = value.split(':')
  const [time, id, kind] = parts
  if (
    parts.length !== 3 ||
    !/^-?\d+$/.test(time) ||
    !Number.isSafeInteger(Number(time)) ||
    !uuid.test(id) ||
    (kind !== 'discussion' && kind !== 'comment' && kind !== 'article')
  )
    throw new HttpError(400, 'Invalid page cursor.')
  return [Number(time), id, kind]
}

type Summary = Pick<Profile, 'website' | 'postCount' | 'commentCount' | 'articleCount'> & {
  login: string | null
  bio: string | null
}
type ActivityRow = Pick<Activity, 'id' | 'title' | 'excerpt' | 'createdAt'> & {
  postId: string
  hasBody: number
} & (
    | {kind: 'article'; canonicalUrl: string; threadUrl: string | null}
    | {kind: 'comment' | 'discussion'; canonicalUrl: null; threadUrl: null}
  )
type Details = Pick<Profile, 'bio' | 'website' | 'useGitHub'>
type Snapshot = GitHubProfile & {login: string}

function httpsUrl(value: unknown) {
  if (typeof value !== 'string') return null
  const input = value.trim()
  if (input.length > 2048 || !/^https:\/\/[^/]/i.test(input) || /[\s\\]/.test(input) || input.includes('\0'))
    return null
  try {
    const url = new URL(input)
    return url.username || url.password || url.href.length > 2048 ? null : url
  } catch {
    return null
  }
}

function plainText(value: unknown, limit: number) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text && text.length <= limit && !text.includes('\0') ? text : null
}

export function githubAvatarUrl(value: unknown): string | null {
  const avatar = httpsUrl(value)
  return avatar?.origin === 'https://avatars.githubusercontent.com' ? avatar.href : null
}

function snapshot(viewer: Viewer, data: GitHubProfile): Snapshot | null {
  if (!Number.isSafeInteger(data.observedAt) || data.observedAt <= 0) return null
  return {
    login: viewer.login,
    name: plainText(data.name, 256),
    bio: plainText(data.bio, 280),
    website: httpsUrl(data.website)?.href ?? null,
    avatarUrl: githubAvatarUrl(data.avatarUrl),
    observedAt: data.observedAt,
  }
}

export async function syncGithubProfile(db: D1Database, viewer: Viewer, data: GitHubProfile) {
  const current = snapshot(viewer, data)
  if (!current) return
  const save = db.prepare(`
    INSERT INTO github_profiles(author_id, author_login, name, bio, website, avatar_url, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(author_id) DO UPDATE SET author_login = excluded.author_login, name = excluded.name,
      bio = excluded.bio, website = excluded.website, avatar_url = excluded.avatar_url, updated_at = excluded.updated_at
    WHERE excluded.updated_at > github_profiles.updated_at
  `)
  const {login, name, bio, website, avatarUrl, observedAt} = current
  await save.bind(viewer.id, login, name, bio, website, avatarUrl, observedAt).run()
}

function storedSnapshot(db: D1Database, id: number) {
  const query = db.prepare(`
    SELECT author_login AS login, name, bio, website, avatar_url AS avatarUrl, updated_at AS observedAt
    FROM github_profiles WHERE author_id = ?
  `)
  return query.bind(id)
}

function latestSnapshot(stored: Snapshot | undefined, owner: Viewer | null, github?: GitHubProfile) {
  const current = owner && github ? snapshot(owner, github) : null
  return current && (!stored || current.observedAt > stored.observedAt) ? current : stored
}

function defaults(github?: Snapshot): Details {
  return {bio: github?.bio ?? '', website: github?.website ?? null, useGitHub: true}
}

// Only public contributions and explicit saves establish a public profile.
// Filter each source by ID so SQLite can merge its author indexes even in
// a correlated lookup for one page of followed authors.
export function publicLogin(id: '?1' | '?2' | 'f.author_id') {
  return `(SELECT author_login FROM (
    SELECT author_login, updated_at AS observed FROM forum_profiles WHERE author_id = ${id}
    UNION ALL
    SELECT author_login, created_at FROM community_feed WHERE author_id = ${id}
    UNION ALL
    SELECT author_login, created_at FROM forum_comments WHERE author_id = ${id}
    ORDER BY observed DESC LIMIT 1
  ))`
}

export async function profile(
  db: D1Database,
  id: number,
  viewer: Viewer | null,
  after: string | null,
  github?: GitHubProfile,
): Promise<Profile> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(404, 'Profile not found.')
  const args = after === null ? [] : cursor(after)
  const summary = db.prepare(`
    SELECT ${publicLogin('?1')} AS login,
           (SELECT count(*) FROM forum_posts WHERE author_id = ?1) AS postCount,
           (SELECT count(*) FROM forum_comments WHERE author_id = ?1) AS commentCount,
           (SELECT count(*) FROM blog_articles WHERE author_id = ?1) AS articleCount,
           bio, website
    FROM (SELECT ?1 AS id) LEFT JOIN forum_profiles ON author_id = id
  `)
  const page = db.prepare(`
    WITH activity AS (
      SELECT kind, id, id AS postId, title, content, created_at AS createdAt, canonical_url AS canonicalUrl,
             thread_url AS threadUrl, has_body AS hasBody
      FROM community_feed WHERE author_id = ?1
      UNION ALL
      SELECT 'comment', c.id, c.post_id, p.title, c.body, c.created_at, NULL, NULL, 0
      FROM forum_comments c JOIN forum_posts p ON p.id = c.post_id WHERE c.author_id = ?1
    )
    SELECT kind, id, postId, title, substr(content, 1, 240) AS excerpt, createdAt, canonicalUrl, threadUrl, hasBody
    FROM activity ${after === null ? '' : 'WHERE (createdAt, id, kind) < (?, ?, ?)'}
    ORDER BY createdAt DESC, id DESC, kind DESC LIMIT ?
  `)
  const [details, activity, stored] = await db.batch([
    summary.bind(id),
    page.bind(id, ...args, pageSize + 1),
    storedSnapshot(db, id),
  ])
  const {login, bio, website, postCount, commentCount, articleCount} = details.results[0] as Summary
  const owner = viewer?.id === id ? viewer : null
  const fallback = owner?.login ?? login
  if (!fallback) throw new HttpError(404, 'Profile not found.')
  const account = latestSnapshot(stored.results[0] as Snapshot | undefined, owner, github)
  const rows = activity.results as ActivityRow[]
  const last = rows[pageSize - 1]
  return {
    author: {id, login: account?.login ?? fallback},
    name: account?.name ?? null,
    avatarUrl: account?.avatarUrl ?? null,
    ...(bio === null ? defaults(account) : {bio, website, useGitHub: false}),
    postCount,
    commentCount,
    articleCount,
    items: rows
      .slice(0, pageSize)
      .map(({kind, postId, canonicalUrl, threadUrl, hasBody, ...item}) =>
        kind === 'article'
          ? {...item, kind, canonicalUrl, ...(hasBody && {readable: true}), ...(threadUrl && {threadUrl})}
          : {...item, kind, postId},
      ),
    next: rows.length > pageSize ? `${last.createdAt}:${last.id}:${last.kind}` : null,
  }
}

export async function saveProfile(
  db: D1Database,
  viewer: Viewer,
  data: Record<string, unknown>,
  github?: GitHubProfile,
): Promise<Details> {
  const keys = Object.keys(data)
  if (keys.length === 1 && data.useGitHub === true) {
    const [, stored] = await db.batch([
      db.prepare('DELETE FROM forum_profiles WHERE author_id = ?').bind(viewer.id),
      storedSnapshot(db, viewer.id),
    ])
    return defaults(latestSnapshot(stored.results[0] as Snapshot | undefined, viewer, github))
  }
  if (keys.some(key => key !== 'bio' && key !== 'website'))
    throw new HttpError(400, 'Only the bio and website can be edited.')
  const bio = typeof data.bio === 'string' ? data.bio.trim() : null
  if (bio === null || bio.length > 280 || bio.includes('\0'))
    throw new HttpError(400, 'Use up to 280 characters for your bio.')
  const input = typeof data.website === 'string' ? data.website.trim() : data.website
  const website = httpsUrl(input)?.href ?? null
  if (input != null && input !== '' && website === null)
    throw new HttpError(400, 'Enter an HTTPS website without credentials, up to 2048 characters.')
  const save = db.prepare(`
    INSERT INTO forum_profiles(author_id, author_login, bio, website, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(author_id) DO UPDATE SET author_login = excluded.author_login, bio = excluded.bio,
      website = excluded.website, updated_at = excluded.updated_at
  `)
  await save.bind(viewer.id, viewer.login, bio, website, Date.now()).run()
  return {bio, website, useGitHub: false}
}
