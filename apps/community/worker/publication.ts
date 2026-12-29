import {COMMUNITY_BODY_MAX_BYTES, communityArticlePath, parseCommunityBody, type CommunityArticle} from '@slug/contract'
import {HttpError} from '../src/model'
import type {Env} from './index'
import {sanitizeArticle} from './sanitize-article'

// Only a GitHub-verified Pages base and paths constructed by the contract
// reach this function. Neither credentials nor redirects cross this boundary.
export async function publicationFile(
  env: Env,
  baseUrl: string,
  file: string,
  limit: number,
  accept = 'application/json',
) {
  const request = new Request(baseUrl + '/' + file, {
    headers: {Accept: accept},
    signal: AbortSignal.timeout(12_000),
    redirect: 'manual',
  })
  const response = await (env.PAGES ? env.PAGES.fetch(request) : fetch(request))
  if (response.status === 404 || response.status === 410) return null
  if (response.status !== 200 || !response.body)
    throw new HttpError(503, 'Could not read ' + file + ' from the published site.')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const {value, done} = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new HttpError(422, 'The published file exceeds the ' + limit / 1048576 + ' MiB limit.')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
}

export async function digestHex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function copyBody(env: Env, baseUrl: string, item: CommunityArticle, key: string) {
  const hash = item.bodyHash
  if (!env.ARTICLES) throw new HttpError(503, 'Community article storage is unavailable.')
  const bytes = await publicationFile(env, baseUrl, communityArticlePath(hash), COMMUNITY_BODY_MAX_BYTES)
  // A missing individual file can mean a Pages deployment is in progress.
  // Only the manifest can withdraw an article.
  if (!bytes || (await digestHex(bytes)) !== hash)
    throw new HttpError(422, 'The article files do not match community.json. Try syncing after publishing finishes.')
  let body
  try {
    body = parseCommunityBody(parseJson(bytes))
    if (body.canonicalUrl !== item.canonicalUrl) throw new Error('Mismatched article.')
    const images = new Map(body.images?.map(image => [image.url, '/article-media/' + hash + '/' + image.hash]))
    body.html = await sanitizeArticle(body.html, body.canonicalUrl, images)
    if (!body.html.trim()) throw new Error('Empty article.')
  } catch {
    throw new HttpError(422, 'Invalid article content. Rebuild your blog with Slug and publish it again.')
  }
  // Never store publisher-supplied HTML without sanitizing it. Only the Worker
  // can write/read this bucket. Each attempt owns distinct immutable keys.
  if (body.images?.length) key += '.media'
  // A stale sync or interrupted upload must not leak files indefinitely.
  await env.DB.prepare('INSERT INTO article_cleanup VALUES (?, ?)')
    .bind(key, Date.now() + 86_400_000)
    .run()
  await env.ARTICLES.put(key, JSON.stringify(body))
  return key
}

interface Copy {
  canonical_url: string
  body_hash: string
  body_key: string
}

// Keep each invocation bounded. A large initial archive links to the publisher
// while the remaining articles are copied on subsequent checks.
export async function stageArticles(
  env: Env,
  repoId: number,
  baseUrl: string,
  articles: CommunityArticle[],
  refresh: boolean,
) {
  const keys = new Map<string, string>()
  const staged: string[] = []
  let pending = false
  const existing = new Map<string, Copy>()
  if (refresh && articles.length) {
    const {results} = await env.DB.prepare(
      'SELECT canonical_url, body_hash, body_key FROM blog_articles WHERE source_repo_id=? AND body_key IS NOT NULL',
    )
      .bind(repoId)
      .all<Copy>()
    for (const row of results) existing.set(row.canonical_url, row)
  }
  for (const item of articles) {
    const old = existing.get(item.canonicalUrl)
    if (old?.body_hash === item.bodyHash) {
      keys.set(item.canonicalUrl, old.body_key)
    } else if (staged.length < 8) {
      const key = await copyBody(env, baseUrl, item, 'articles/' + repoId + '/' + crypto.randomUUID() + '.json')
      staged.push(key)
      keys.set(item.canonicalUrl, key)
    } else pending = true
  }
  return {keys, staged, pending}
}

export async function collectArticles(env: Env) {
  if (!env.ARTICLES) return
  const {results} = await env.DB.prepare(
    'SELECT object_key FROM article_cleanup WHERE delete_after <= ? ORDER BY delete_after LIMIT 32',
  )
    .bind(Date.now())
    .all<{object_key: string}>()
  if (!results.length) return
  const keys: string[] = []
  for (const {object_key: key} of results) {
    if (key.endsWith('.media')) {
      const batch = await env.ARTICLES.list({prefix: key + '/', limit: 256})
      if (batch.objects.length) await env.ARTICLES.delete(batch.objects.map(object => object.key))
      if (batch.truncated) continue
    }
    keys.push(key)
  }
  await env.ARTICLES.delete(keys)
  await env.DB.prepare('DELETE FROM article_cleanup WHERE object_key IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(keys))
    .run()
}
