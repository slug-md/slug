import {createHash} from 'node:crypto'
import type {D1Database, D1PreparedStatement} from '@cloudflare/workers-types'
import type {CommunityManifest} from '@slug/contract'
import {HttpError} from '../src/model'
import {continuationCopies, firstCopies, type BodyRef} from './publication'

interface Indexed {
  id: string
  canonical_url: string
  revision: string | null
  body_hash: string | null
  body_key: string | null
}

interface Change extends BodyRef {
  title: string
  excerpt: string
  createdAt: number
  topics: string[]
  threadUrl: string | null
  revision: string
  key: string | null
}

export interface Changes {
  upserts: Change[]
  removals: string[]
  pending: BodyRef[]
  nextPublication: number | null
}

interface Site {
  repoId: number
  owner: string
  repo: string
}

function threadUrl(site: Site, manifest: CommunityManifest, article?: string) {
  if (!article || !manifest.commentsOrigin) return null
  const url = new URL('/thread/', manifest.commentsOrigin)
  url.search = new URLSearchParams({owner: site.owner, repo: site.repo, article}).toString()
  if (manifest.category) url.searchParams.set('category', manifest.category)
  return url.href
}

// The source revision is a concurrency token. Each article revision now
// identifies its indexed values, including secondary topics and the effective
// thread link. Legacy UUIDs simply miss once, retaining IDs and stored bodies.
export async function diffArticles(
  db: D1Database,
  site: Site,
  manifest: CommunityManifest,
  now: number,
  refresh: boolean,
) {
  const existing = new Map<string, Indexed>()
  if (refresh) {
    const {results} = await db
      .prepare('SELECT id, canonical_url, revision, body_hash, body_key FROM blog_articles WHERE source_repo_id=?')
      .bind(site.repoId)
      .all<Indexed>()
    for (const row of results) existing.set(row.canonical_url, row)
  }

  const upserts: Change[] = []
  const pending: BodyRef[] = []
  let nextPublication: number | null = null
  for (const item of manifest.articles) {
    const createdAt = Date.parse(item.publishedAt)
    if (createdAt > now) {
      nextPublication = Math.min(nextPublication ?? Infinity, createdAt)
      continue
    }
    const {canonicalUrl, bodyHash, topics} = item
    const old = existing.get(canonicalUrl)
    existing.delete(canonicalUrl)
    const id = old?.id ?? crypto.randomUUID()
    const key = old?.body_hash === bodyHash ? old.body_key : null
    // One extra row tells the scheduler when more copies remain.
    if (!key && pending.length <= firstCopies) pending.push({id, canonicalUrl, bodyHash})
    const fields = {
      title: item.title.trim().slice(0, 300),
      excerpt: item.description.trim().slice(0, 500),
      createdAt,
      topics,
      threadUrl: threadUrl(site, manifest, item.discussionUrl),
    }
    const revision = createHash('sha256')
      .update(JSON.stringify([site.owner, bodyHash, fields]))
      .digest('hex')
    if (revision !== old?.revision) upserts.push({id, canonicalUrl, bodyHash, revision, key, ...fields})
  }
  return {upserts, removals: Array.from(existing.values(), row => row.id), pending, nextPublication}
}

export async function pendingArticles(
  db: D1Database,
  repoId: number,
  nextPublication: number | null,
): Promise<Changes> {
  const {results} = await db
    .prepare(
      `
    SELECT id, canonical_url AS canonicalUrl, body_hash AS bodyHash FROM blog_articles
    WHERE source_repo_id=? AND body_key IS NULL AND body_hash IS NOT NULL ORDER BY rowid LIMIT ?
  `,
    )
    .bind(repoId, continuationCopies + 1)
    .all<BodyRef>()
  return {upserts: [], removals: [], pending: results, nextPublication}
}

// Every mutation joins or checks the winning source revision in the same
// transaction as its claim. A body-only continuation never touches topics.
export function indexStatements(
  db: D1Database,
  repoId: number,
  revision: string,
  changes: Changes,
  copies: {keys: Map<string, string>; prefix: string | null},
) {
  const batch: D1PreparedStatement[] = []
  const guard = 'EXISTS (SELECT 1 FROM blog_sources WHERE repo_id=? AND revision=?)'
  // Keep the article ID lookup selective. A standalone source_repo_id=?
  // makes SQLite scan every article in the source for a short list of keys.
  const source = 'source_repo_id IN (SELECT repo_id FROM blog_sources WHERE repo_id=? AND revision=?)'
  const {prefix} = copies
  const keys = new Map(copies.keys)
  if (changes.upserts.length) {
    const upsert = db.prepare(`
      INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login,
                                title, excerpt, topic, created_at, thread_url, revision, body_hash, body_key)
      SELECT j.value ->> '$.id', s.repo_id, j.value ->> '$.canonicalUrl', s.author_id, s.author_login,
             j.value ->> '$.title', j.value ->> '$.excerpt', j.value ->> '$.topic',
             j.value ->> '$.createdAt', j.value ->> '$.threadUrl', j.value ->> '$.revision',
             j.value ->> '$.bodyHash', j.value ->> '$.key'
      FROM blog_sources s, json_each(?) j WHERE s.repo_id=? AND s.revision=?
      ON CONFLICT(id) DO UPDATE SET author_login = excluded.author_login, title = excluded.title,
        excerpt = excluded.excerpt, topic = excluded.topic, created_at = excluded.created_at,
        thread_url = excluded.thread_url, revision = excluded.revision,
        body_hash = excluded.body_hash, body_key = excluded.body_key
    `)
    // The topic triggers reset the set to the first topic on upsert.
    const addTopics = db.prepare(`
      INSERT INTO blog_article_topics(article_id, topic, position)
      SELECT j.value ->> '$.id', t.value, t.key + 1
      FROM json_each(?) j JOIN json_each(j.value, '$.topics') t WHERE ${guard}
    `)
    const rows: string[] = []
    const extra: string[] = []
    let size = 0
    function flush() {
      if (rows.length) batch.push(upsert.bind('[' + rows.join(',') + ']', repoId, revision))
      if (extra.length) batch.push(addTopics.bind('[' + extra.join(',') + ']', repoId, revision))
      rows.length = extra.length = size = 0
    }
    for (const {topics, ...item} of changes.upserts) {
      const {id} = item
      const row = JSON.stringify({...item, topic: topics[0], key: keys.get(id) ?? item.key})
      keys.delete(id)
      const tags = topics.length > 1 ? JSON.stringify({id, topics: topics.slice(1)}) : ''
      // At most three UTF-8 bytes per UTF-16 code unit.
      const length = Math.max(row.length, tags.length)
      if (length > 128_000) throw new HttpError(422, 'An article’s metadata is too large to index.')
      if (size + length > 160_000) flush()
      rows.push(row)
      if (tags) extra.push(tags)
      size += length
    }
    flush()
  }
  if (changes.removals.length) {
    batch.push(
      db
        .prepare(
          `
      DELETE FROM blog_articles WHERE id IN (SELECT value FROM json_each(?))
      AND ${source}
    `,
        )
        .bind(JSON.stringify(changes.removals), repoId, revision),
    )
  }
  if (keys.size) {
    batch.push(
      db
        .prepare(
          `
      UPDATE blog_articles SET body_key=j.value FROM json_each(?) j
      WHERE blog_articles.id=j.key AND body_key IS NULL AND ${source}
    `,
        )
        .bind(JSON.stringify(Object.fromEntries(keys)), repoId, revision),
    )
  }
  if (prefix) {
    batch.push(db.prepare(`DELETE FROM article_cleanup WHERE object_key=? AND ${guard}`).bind(prefix, repoId, revision))
  }
  return batch
}
