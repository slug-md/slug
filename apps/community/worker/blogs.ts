import type {D1Database} from '@cloudflare/workers-types'
import {
  COMMUNITY_MANIFEST,
  MANIFEST_MAX_BYTES,
  readCommunityParts,
  communityManifestPartPath,
  parseCommunityRoot,
  parsePagesBaseUrl,
  validCommunityOwner,
  validCommunityRepo,
  type CommunityManifest,
} from '@slug/contract'
import {HttpError, type Viewer} from '../src/model'
import type {BlogSource} from '../src/api'
import type {Env} from './index'
import {diffArticles, indexStatements, pendingArticles} from './article-index'
import {
  collectArticles,
  continuationCopies,
  digestHex,
  firstCopies,
  parseJson,
  publicationFile,
  stageArticles,
} from './publication'

const minute = 60_000
const hour = 3_600_000
const backoff = (failures: number) => Math.min(hour, minute * 2 ** failures)
const coolingDown = () => new HttpError(429, 'GitHub Pages verification is temporarily rate limited. Try again later.')
const stale = () => new HttpError(409, 'This blog changed during sync. Reload and try again.')

interface Source {
  repo_id: number
  author_id: number
  author_login: string
  repo: string
  base_url: string
  next_publication: number | null
  community_origin: string
  revision: string
  manifest_hash: string
  lease_until: number
  failures: number
  retry_after: number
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

// Accept only delta-seconds or a canonical HTTP date. Cap an upstream mistake
// at one day and retain our normal exponential retry floor.
function retryDelay(value: string | null) {
  if (!value) return
  if (/^[0-9]+$/.test(value)) return Math.min(Number(value), 86_400) * 1000
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toUTCString() !== value) return
  return Math.min(date.getTime() - Date.now(), 24 * hour)
}

async function verify(env: Env, origin: string, viewer: Viewer, repo: string, source?: Source) {
  const url = new URL('/auth/pages', origin)
  url.search = new URLSearchParams({owner: viewer.login, repo}).toString()
  // No reader cookie or GitHub token is needed. The service uses its own installation.
  const response = await env.COMMENTS.fetch(new Request(url, {redirect: 'manual'}))
  if (response.status === 422) return null
  const failure = new HttpError(503, 'GitHub Pages verification is unavailable. Try again later.')
  if (response.status === 429 || response.status === 503) {
    const delay = retryDelay(response.headers.get('Retry-After'))
    if (source && (response.status === 429 || delay !== undefined)) {
      // A newer deployment may already have invalidated this revision. The
      // same repository and owner still share this upstream limit.
      const until = Date.now() + Math.max(backoff(source.failures), delay ?? 0)
      await env.DB.prepare(
        'UPDATE blog_sources SET retry_after=max(retry_after, ?) WHERE repo_id=? AND author_id=? AND community_origin=?',
      )
        .bind(until, source.repo_id, viewer.id, origin)
        .run()
    }
    if (response.status === 429) throw coolingDown()
  }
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

const invalidManifest = () =>
  new HttpError(422, 'Invalid community.json. Rebuild your blog with Slug and publish it again.')

async function readManifest(env: Env, site: Repository, bytes: Uint8Array): Promise<CommunityManifest> {
  let root
  try {
    root = parseCommunityRoot(parseJson(bytes))
  } catch {
    throw invalidManifest()
  }
  if (
    root.baseUrl !== site.baseUrl ||
    root.owner.toLowerCase() !== site.owner.toLowerCase() ||
    root.repo.toLowerCase() !== site.repo.toLowerCase()
  )
    throw new HttpError(422, 'The published manifest does not match this GitHub Pages repository.')
  if (root.version === 1) return root

  try {
    return await readCommunityParts(root, async part => {
      const bytes = await publicationFile(env, site.baseUrl, communityManifestPartPath(part.hash), part.bytes)
      // Only the root can withdraw an opt-in. Mixed Pages deployments are retried.
      if (!bytes || bytes.length !== part.bytes || (await digestHex(bytes)) !== part.hash)
        throw new HttpError(422, 'Manifest parts do not match community.json. Try syncing after publishing finishes.')
      return parseJson(bytes)
    })
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw invalidManifest()
  }
}

async function publish(env: Env, origin: string, site: Repository, previous?: Source, limit = continuationCopies) {
  const {DB: db} = env
  const {repoId, ownerId, owner, repo, baseUrl} = site
  const bytes = await publicationFile(env, baseUrl, COMMUNITY_MANIFEST, MANIFEST_MAX_BYTES)
  if (!bytes) return false

  // A validated root commits to every part and article hash. Reuse the index
  // only for the same GitHub identity and before the next scheduled post.
  const hash = await digestHex(bytes)
  const now = Date.now()
  const unchanged =
    previous?.manifest_hash === hash &&
    previous.author_login === owner &&
    previous.repo === repo &&
    previous.base_url === baseUrl &&
    (previous.next_publication === null || previous.next_publication > now)
  const changes = unchanged
    ? await pendingArticles(db, repoId, previous.next_publication, limit)
    : await diffArticles(db, site, await readManifest(env, site, bytes), now, !!previous)
  const copies = await stageArticles(env, repoId, baseUrl, changes.pending, unchanged ? limit : firstCopies)
  const {nextPublication} = changes
  const nextCheck = changes.pending.length > copies.keys.size ? now : Math.min(now + hour, nextPublication ?? Infinity)
  // Advance the source revision on every successful check, including no-ops.
  // A slower sync or a concurrent disconnect must never resurrect old data.
  const revision = crypto.randomUUID()
  const claim = previous
    ? db
        .prepare(
          `UPDATE blog_sources SET base_url=?, author_login=?, repo=?, revision=?, manifest_hash=?, synced_at=?, next_check=?, next_publication=?,
          lease_until=0, failures=0
        WHERE repo_id=? AND revision=?`,
        )
        .bind(baseUrl, owner, repo, revision, hash, now, nextCheck, nextPublication, repoId, previous.revision)
    : db
        .prepare(
          `INSERT INTO blog_sources(repo_id, author_id, author_login, repo, base_url, community_origin, revision, manifest_hash, synced_at, next_check, next_publication)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(repo_id) DO NOTHING`,
        )
        .bind(repoId, ownerId, owner, repo, baseUrl, origin, revision, hash, now, nextCheck, nextPublication)
  const statements = indexStatements(db, repoId, revision, changes, copies)
  const result = statements.length ? (await db.batch([claim, ...statements]))[0] : await claim.run()
  if (!result.meta.changes) throw previous ? stale() : new HttpError(409, 'Blog already connected. Use Sync now.')
  return true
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

async function refresh(env: Env, source: Source, limit = continuationCopies) {
  const {community_origin: origin, author_id: id, author_login: login, repo} = source
  if (source.retry_after > Date.now()) throw coolingDown()
  const site = await verify(env, origin, {id, login}, repo, source)
  if (!site || site.repoId !== source.repo_id || !(await publish(env, origin, site, source, limit))) {
    await disconnect(env.DB, source)
    return 'Blog disconnected because the repository or its public opt-in is no longer available.'
  }
  return 'Blog synced.'
}

export async function manageBlogs(env: Env, origin: string, viewer: Viewer, data: Record<string, unknown>) {
  const {action, repo, repoId} = data
  if (Object.keys(data).length !== 2) throw new HttpError(400, 'Expected a blog action and repository.')
  if (action === 'connect') {
    if (!validCommunityRepo(repo) || !validCommunityOwner(viewer.login))
      throw new HttpError(400, 'Enter a GitHub repository name.')
    const limited = await env.DB.prepare(
      'SELECT 1 FROM blog_sources WHERE author_id=? AND repo=? COLLATE NOCASE AND retry_after>?',
    )
      .bind(viewer.id, repo, Date.now())
      .first()
    if (limited) throw coolingDown()
    const site = await verify(env, origin, viewer, repo)
    if (!site)
      throw new HttpError(422, 'Use a public GitHub Pages repository you own with the Slug GitHub App installed.')
    const connected = await env.DB.prepare('SELECT 1 FROM blog_sources WHERE repo_id=?').bind(site.repoId).first()
    if (connected) throw new HttpError(409, 'Blog already connected. Use Sync now.')
    if (!(await publish(env, origin, site)))
      throw new HttpError(422, 'Publish your site with community: true in slug.yml before connecting it.')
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

async function refreshScheduled(env: Env, source: Source, limit: number) {
  const now = Date.now()
  const revision = crypto.randomUUID()
  // Claim only when a slot is free. The revision also fences a late completion
  // after lease expiry, a manual sync, a deployment hint or a disconnect.
  const claim = await env.DB.prepare(
    `
    UPDATE blog_sources SET revision=?, lease_until=?
    WHERE repo_id=? AND revision=? AND next_check<=? AND lease_until<=? AND retry_after<=?
  `,
  )
    .bind(revision, now + 5 * minute, source.repo_id, source.revision, now, now, now)
    .run()
  if (!claim.meta.changes) return

  try {
    // A hard CPU or memory stop can leave an expired lease without ever
    // reaching catch. Retry that batch on the smaller manual budget too.
    const retry = source.failures > 0 || source.lease_until > 0
    await refresh(env, {...source, revision}, retry ? Math.min(continuationCopies, limit) : limit)
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 503
    if (status !== 409) console.error('Blog refresh failed', source.repo_id, status)
    await env.DB.prepare(
      `
      UPDATE blog_sources SET next_check=max(?,retry_after), failures=min(failures+1,6), lease_until=0
      WHERE repo_id=? AND revision=?
    `,
    )
      .bind(Date.now() + backoff(source.failures), source.repo_id, revision)
      .run()
  }
}

// A minute tick does not imply a minute poll. Completed blogs keep their
// hourly cadence. New deployments and unfinished imports use the same queue.
export async function refreshDue(env: Env) {
  const deadline = Date.now() + 45_000
  try {
    await collectArticles(env)
  } catch {
    // The cleanup queue survives a transient storage outage.
    console.error('Could not reclaim withdrawn articles.')
  }
  const now = Date.now()
  const {results} = await env.DB.prepare(
    `
    SELECT * FROM blog_sources WHERE next_check<=? AND lease_until<=? AND retry_after<=?
    ORDER BY next_check, repo_id LIMIT 8
  `,
  )
    .bind(now, now, now)
    .all<Source>()
  if (!results.length) return
  // Two sources with three concurrent copies each fit six outgoing
  // connections. 2,048 copies cost at most 4,096 Pages/R2 subrequests.
  const limit = Math.min(1024, Math.floor(2048 / results.length))
  async function drain() {
    while (Date.now() < deadline) {
      const source = results.shift()
      if (!source) break
      await refreshScheduled(env, source, limit)
    }
  }
  await Promise.all([drain(), drain()])
}
