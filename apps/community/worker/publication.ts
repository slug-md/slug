import {COMMUNITY_BODY_MAX_BYTES, communityArticlePath, parseCommunityBody} from '@slug/contract'
import {HttpError} from '../src/model'
import type {Env} from './index'
import {articleWriter, putSingle, releaseArticleObjects} from './article-store'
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
      throw new HttpError(422, 'The published file exceeds the limit of ' + limit + ' bytes.')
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
  return JSON.parse(new TextDecoder('utf-8', {fatal: true, ignoreBOM: false}).decode(bytes))
}

export async function digestHex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export interface BodyRef {
  id: string
  canonicalUrl: string
  bodyHash: string
}

async function prepareBody(env: Env, baseUrl: string, item: BodyRef) {
  const hash = item.bodyHash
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
  return {id: item.id, json: JSON.stringify(body), media: !!body.images?.length, bytes: bytes.length}
}

// Keep the interactive connect small. Continuations work from the pending
// index, with a separate budget for small bodies. Check byte and time budgets
// between groups so even a single maximum-size article can make progress.
export const firstCopies = 8
export const continuationCopies = 128

export async function stageArticles(env: Env, repoId: number, baseUrl: string, pending: BodyRef[], limit: number) {
  const keys = new Map<string, string>()
  if (!pending.length) return {keys, prefix: null}
  const bucket = env.ARTICLES
  if (!bucket) throw new HttpError(503, 'Community article storage is unavailable.')
  // Only normal scheduled continuations exceed the manual limit. Keep small
  // updates, retries and interactive imports on their existing budget.
  const pack = !env.SINGLE_ARTICLE_OBJECTS && limit > continuationCopies && pending.length > firstCopies
  const byteLimit = pack ? limit * 12 * 1024 : 2 * 1024 * 1024
  // Reserve the entire attempt before its first R2 write. One marker covers
  // even a partially uploaded group, and only the winning D1 batch clears it.
  const prefix = 'articles/' + repoId + '/' + crypto.randomUUID() + '/'
  await env.DB.prepare('INSERT INTO article_cleanup VALUES (?, ?)')
    .bind(prefix, Date.now() + 86_400_000)
    .run()
  const writer = pack ? articleWriter(bucket, prefix, keys) : null
  const deadline = Date.now() + 30_000
  let bytes = 0
  for (let i = 0; i < Math.min(limit, pending.length); i += 3) {
    const group = pending.slice(i, Math.min(i + 3, limit))
    const results = await Promise.allSettled(
      group.map(async item => {
        const copy = await prepareBody(env, baseUrl, item)
        if (!writer) keys.set(copy.id, await putSingle(bucket, prefix, copy))
        return copy
      }),
    )
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
      const copy = result.value
      if (writer) await writer.append(copy)
      bytes += copy.bytes
    }
    if (bytes >= byteLimit || Date.now() >= deadline) break
  }
  await writer?.flush()
  return {keys, prefix}
}

export async function collectArticles(env: Env) {
  if (!env.ARTICLES) return
  const {results} = await env.DB.prepare(
    'SELECT object_key FROM article_cleanup WHERE delete_after <= ? ORDER BY delete_after LIMIT 32',
  )
    .bind(Date.now())
    .all<{object_key: string}>()
  if (!results.length) return
  const keys = await releaseArticleObjects(
    env.ARTICLES,
    results.map(row => row.object_key),
  )
  if (!keys.length) return
  await env.DB.prepare('DELETE FROM article_cleanup WHERE object_key IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(keys))
    .run()
}
