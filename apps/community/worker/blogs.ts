import type {D1Database} from '@cloudflare/workers-types'
import {
  COMMUNITY_MANIFEST,
  MANIFEST_MAX_BYTES,
  parseCommunityManifest,
  parsePagesBaseUrl,
  validCommunityOwner,
  validCommunityRepo,
  type CommunityManifest,
} from '@slug/contract'
import {HttpError, type Viewer} from '../src/model'
import type {BlogSource} from '../src/api'
import type {Env} from './index'
import {collectArticles, parseJson, publicationFile, stageArticles} from './publication'

const hour = 3_600_000
const stale = () => new HttpError(409, 'This blog changed during sync. Reload and try again.')

interface Source {
  repo_id: number
  author_id: number
  author_login: string
  repo: string
  community_origin: string
  revision: string
  manifest_hash: string
}

interface Repository {
  repoId: number
  ownerId: number
  owner: string
  repo: string
  baseUrl: string
}

export async function listBlogs(db: D1Database, viewer: Viewer) {
  const {results} = await db
    .prepare(
      `
    SELECT repo_id AS repoId, repo, base_url AS baseUrl, synced_at AS syncedAt,
           (SELECT count(*) FROM blog_articles WHERE source_repo_id = repo_id) AS articles
    FROM blog_sources WHERE author_id = ? ORDER BY repo COLLATE NOCASE
  `,
    )
    .bind(viewer.id)
    .all<BlogSource>()
  return results
}

async function verify(env: Env, origin: string, viewer: Viewer, repo: string) {
  const url = new URL('/auth/pages', origin)
  url.search = new URLSearchParams({owner: viewer.login, repo}).toString()
  // No reader cookie or GitHub token is needed. The service uses its own installation.
  const response = await env.COMMENTS.fetch(new Request(url, {redirect: 'manual'}))
  if (response.status === 422) return null
  const failure = new HttpError(503, 'GitHub Pages verification is unavailable. Try again later.')
  if (!response.ok) throw failure
  const info = (await response.json()) as Repository
  if (
    !Number.isSafeInteger(info?.repoId) ||
    info.repoId <= 0 ||
    !Number.isSafeInteger(info.ownerId) ||
    info.ownerId <= 0 ||
    !validCommunityOwner(info.owner) ||
    !validCommunityRepo(info.repo) ||
    typeof info.baseUrl !== 'string'
  )
    throw failure
  if (
    info.ownerId !== viewer.id ||
    info.owner.toLowerCase() !== viewer.login.toLowerCase() ||
    info.repo.toLowerCase() !== repo.toLowerCase()
  )
    return null
  const base = parsePagesBaseUrl(info.baseUrl, {disallowedOrigin: origin})
  if (!base.ok || info.baseUrl !== base.value.baseUrl) throw failure
  return info
}

async function readManifest(env: Env, site: Repository) {
  const bytes = await publicationFile(env, site.baseUrl, COMMUNITY_MANIFEST, MANIFEST_MAX_BYTES)
  if (!bytes) return null
  let manifest: CommunityManifest
  try {
    manifest = parseCommunityManifest(parseJson(bytes))
  } catch {
    throw new HttpError(422, 'Invalid community.json. Rebuild your blog with Slug and publish it again.')
  }
  if (
    manifest.baseUrl !== site.baseUrl ||
    manifest.owner.toLowerCase() !== site.owner.toLowerCase() ||
    manifest.repo.toLowerCase() !== site.repo.toLowerCase()
  )
    throw new HttpError(422, 'The published manifest does not match this GitHub Pages repository.')
  return manifest
}

function threadUrl(site: Repository, manifest: CommunityManifest, article?: string) {
  if (!article || !manifest.commentsOrigin) return null
  const url = new URL('/thread/', manifest.commentsOrigin)
  url.search = new URLSearchParams({owner: site.owner, repo: site.repo, article}).toString()
  if (manifest.category) url.searchParams.set('category', manifest.category)
  return url.href
}

async function publish(env: Env, origin: string, site: Repository, manifest: CommunityManifest, previous?: Source) {
  const {DB: db} = env
  const revision = crypto.randomUUID()
  const now = Date.now()
  const {repoId, ownerId, owner, repo, baseUrl} = site
  // Hash only currently eligible posts. A scheduled post becomes a real change
  // when its publication date arrives, even if Pages still serves the same file.
  const articles = manifest.articles.filter(item => Date.parse(item.publishedAt) <= now)
  const snapshot = new TextEncoder().encode(JSON.stringify([owner, repo, {...manifest, articles}]))
  const digest = await crypto.subtle.digest('SHA-256', snapshot)
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))
  const unchanged = previous?.manifest_hash === hash
  const copies = unchanged ? null : await stageArticles(env, repoId, baseUrl, articles, !!previous)
  // An unfinished import remains eligible even when the manifest hasn't changed.
  const savedHash = copies?.pending ? '' : hash
  const nextCheck = copies?.pending ? now : now + hour
  // The first statement claims this revision. Every subsequent statement in
  // this atomic D1 batch is a no-op if another sync or a disconnect won.
  const claim = previous
    ? db
        .prepare(
          `UPDATE blog_sources SET base_url=?, author_login=?, repo=?, revision=?, manifest_hash=?, synced_at=?, next_check=?
        WHERE repo_id=? AND revision=?`,
        )
        .bind(baseUrl, owner, repo, revision, savedHash, now, nextCheck, repoId, previous.revision)
    : db
        .prepare(
          `INSERT INTO blog_sources(repo_id, author_id, author_login, repo, base_url, community_origin, revision, manifest_hash, synced_at, next_check)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(repo_id) DO NOTHING`,
        )
        .bind(repoId, ownerId, owner, repo, baseUrl, origin, revision, savedHash, now, nextCheck)
  if (!copies) {
    // Advance the source revision even if no article needs a write. A slower
    // in-flight refresh must still lose to this successful check.
    if (!(await claim.run()).meta.changes) throw stale()
    return
  }
  const upsert = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login,
                              title, excerpt, topic, created_at, thread_url, revision, body_hash, body_key)
    SELECT coalesce(old.id, j.value ->> '$.id'), s.repo_id, j.value ->> '$.url', s.author_id, s.author_login,
           j.value ->> '$.title', j.value ->> '$.excerpt', j.value ->> '$.topic',
           j.value ->> '$.createdAt', j.value ->> '$.threadUrl', s.revision, j.value ->> '$.hash', j.value ->> '$.key'
    FROM blog_sources s, json_each(?) j
    LEFT JOIN blog_articles old ON old.source_repo_id = s.repo_id AND old.canonical_url = j.value ->> '$.url'
    WHERE s.repo_id = ? AND s.revision = ?
    ON CONFLICT(id) DO UPDATE SET author_login = excluded.author_login, title = excluded.title,
      excerpt = excluded.excerpt, topic = excluded.topic, created_at = excluded.created_at,
      thread_url = excluded.thread_url, revision = excluded.revision,
      body_hash = excluded.body_hash, body_key = excluded.body_key
  `)
  // The upsert triggers reset each indexed set to its first topic. Resolve
  // retained article IDs by canonical URL only within the winning revision.
  const addTopics = db.prepare(`
    INSERT INTO blog_article_topics(article_id, topic, position)
    SELECT a.id, t.value, t.key + 1
    FROM json_each(?) j CROSS JOIN blog_articles a JOIN json_each(j.value, '$.topics') t
    WHERE a.canonical_url = j.value ->> '$.url' AND a.source_repo_id = ? AND a.revision = ?
  `)
  const batch = [claim]
  // Keep bound values small even for a large archive. Never index post HTML.
  const rows: string[] = []
  const extraTopics: string[] = []
  let length = 0
  function flush() {
    if (rows.length) batch.push(upsert.bind('[' + rows.join(',') + ']', repoId, revision))
    if (extraTopics.length) batch.push(addTopics.bind('[' + extraTopics.join(',') + ']', repoId, revision))
    rows.length = 0
    extraTopics.length = 0
    length = 0
  }
  for (const item of articles) {
    const row = JSON.stringify({
      id: crypto.randomUUID(),
      url: item.canonicalUrl,
      hash: item.bodyHash,
      key: copies.keys.get(item.canonicalUrl),
      title: item.title.trim().slice(0, 300),
      excerpt: item.description.trim().slice(0, 500),
      createdAt: Date.parse(item.publishedAt),
      topic: item.topics[0],
      threadUrl: threadUrl(site, manifest, item.discussionUrl),
    })
    const tags = item.topics.length > 1 ? JSON.stringify({url: item.canonicalUrl, topics: item.topics.slice(1)}) : ''
    const size = Math.max(row.length, tags.length)
    if (size > 128_000) throw new HttpError(422, 'An article’s metadata is too large to index.')
    if (length + size > 160_000) flush()
    rows.push(row)
    if (tags) extraTopics.push(tags)
    length += size
  }
  flush()
  batch.push(
    db
      .prepare(
        `DELETE FROM blog_articles WHERE source_repo_id = ?1 AND revision IS NOT ?2
    AND EXISTS (SELECT 1 FROM blog_sources WHERE repo_id = ?1 AND revision = ?2)`,
      )
      .bind(repoId, revision),
  )
  if (copies.staged.length) {
    batch.push(
      db
        .prepare(
          `DELETE FROM article_cleanup WHERE object_key IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM blog_sources WHERE repo_id=? AND revision=?)`,
        )
        .bind(JSON.stringify(copies.staged), repoId, revision),
    )
  }
  const [result] = await db.batch(batch)
  if (!result.meta.changes) throw previous ? stale() : new HttpError(409, 'Blog already connected. Use Sync now.')
}

async function disconnect(db: D1Database, source: Source) {
  const {repo_id, revision} = source
  const [, result] = await db.batch([
    db
      .prepare(
        `DELETE FROM blog_articles WHERE source_repo_id = ?1
      AND EXISTS (SELECT 1 FROM blog_sources WHERE repo_id = ?1 AND revision = ?2)`,
      )
      .bind(repo_id, revision),
    db.prepare('DELETE FROM blog_sources WHERE repo_id = ? AND revision = ?').bind(repo_id, revision),
  ])
  if (!result.meta.changes) throw stale()
}

async function refresh(env: Env, source: Source) {
  const {community_origin: origin, author_id: id, author_login: login, repo} = source
  const site = await verify(env, origin, {id, login}, repo)
  const manifest = site && site.repoId === source.repo_id && (await readManifest(env, site))
  if (!site || !manifest) {
    await disconnect(env.DB, source)
    return 'Blog disconnected because the repository or its public opt-in is no longer available.'
  }
  await publish(env, origin, site, manifest, source)
  return 'Blog synced.'
}

export async function manageBlogs(env: Env, origin: string, viewer: Viewer, data: Record<string, unknown>) {
  const {action, repo, repoId} = data
  if (Object.keys(data).length !== 2) throw new HttpError(400, 'Expected a blog action and repository.')
  if (action === 'connect') {
    if (!validCommunityRepo(repo) || !validCommunityOwner(viewer.login))
      throw new HttpError(400, 'Enter a GitHub repository name.')
    const site = await verify(env, origin, viewer, repo)
    if (!site)
      throw new HttpError(422, 'Use a public GitHub Pages repository you own with the Slug GitHub App installed.')
    const connected = await env.DB.prepare('SELECT 1 FROM blog_sources WHERE repo_id=?').bind(site.repoId).first()
    if (connected) throw new HttpError(409, 'Blog already connected. Use Sync now.')
    const manifest = await readManifest(env, site)
    if (!manifest) throw new HttpError(422, 'Publish your site with community: true in slug.yml before connecting it.')
    await publish(env, origin, site, manifest)
    return 'Blog connected.'
  }
  if ((action !== 'sync' && action !== 'disconnect') || typeof repoId !== 'number' || !Number.isSafeInteger(repoId))
    throw new HttpError(400, 'Invalid blog action or repository.')
  const source = await env.DB.prepare('SELECT * FROM blog_sources WHERE repo_id = ? AND author_id = ?')
    .bind(repoId, viewer.id)
    .first<Source>()
  if (!source) throw new HttpError(404, 'Connected blog not found.')
  if (action === 'sync') return refresh(env, source)
  await disconnect(env.DB, source)
  return 'Blog disconnected.'
}

// Bound work per invocation and move transient failures to the back of the queue.
// Keep the last complete index on timeouts, rate limits and malformed responses.
export async function refreshDue(env: Env) {
  try {
    await collectArticles(env)
  } catch {
    // The cleanup queue survives a transient storage outage.
    console.error('Could not reclaim withdrawn articles.')
  }
  const now = Date.now()
  const {results} = await env.DB.prepare('SELECT * FROM blog_sources WHERE next_check <= ? ORDER BY next_check LIMIT 8')
    .bind(now)
    .all<Source>()
  for (const source of results) {
    try {
      await refresh(env, source)
    } catch (error) {
      console.error('Blog refresh failed', source.repo_id, error instanceof HttpError ? error.status : 503)
      await env.DB.prepare('UPDATE blog_sources SET next_check = ? WHERE repo_id = ? AND revision = ?')
        .bind(now + hour, source.repo_id, source.revision)
        .run()
    }
  }
}
