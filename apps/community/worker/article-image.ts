import {COMMUNITY_IMAGE_MAX_BYTES, type CommunityBody} from '@slug/contract'
import type {Env} from './index'
import {digestHex, publicationFile} from './publication'

const typeByExtension = new Map([
  ['png', 'image/png'],
  ['gif', 'image/gif'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
])

// Only active article revisions can expose images. The client supplies two
// hashes, never a URL. The verified body is the sole source of publisher URLs.
export async function articleImage(env: Env, path: string, head: boolean) {
  const match = /^\/article-media\/([0-9a-f]{64})\/([0-9a-f]{64})$/.exec(path)
  const missing = () => new Response(null, {status: 404})
  if (!match || !env.ARTICLES) return missing()
  const [, articleHash, imageHash] = match
  const active = env.DB.prepare('SELECT body_key FROM blog_articles WHERE body_hash=? AND body_key IS NOT NULL').bind(
    articleHash,
  )
  const parent = await active.first<string>('body_key')
  if (!parent) return missing()
  const key = parent + '/' + imageHash
  const cached = await env.ARTICLES.get(key)
  const headers = new Headers({
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-cache',
    'X-Content-Type-Options': 'nosniff',
  })
  if (cached) {
    headers.set('Content-Type', cached.httpMetadata?.contentType ?? 'application/octet-stream')
    // Workers and DOM type declarations disagree on the stream reader's
    // done result. Forward the native R2 stream without buffering another copy.
    const stream = cached.body as unknown as ReadableStream<Uint8Array>
    return new Response(head ? null : stream, {headers})
  }
  const object = await env.ARTICLES.get(parent)
  const body = await object?.json<CommunityBody>()
  const image = body?.images?.find(item => item.hash === imageHash)
  if (!image) return missing()
  const type = typeByExtension.get(image.url.slice(image.url.lastIndexOf('.') + 1).toLowerCase())
  if (!type) return missing()
  headers.set('Content-Type', type)
  if (head) return new Response(null, {headers})
  const url = new URL(image.url)
  const bytes = await publicationFile(env, url.origin, url.pathname.slice(1), COMMUNITY_IMAGE_MAX_BYTES, 'image/*')
  if (!bytes || (await digestHex(bytes)) !== imageHash) return new Response(null, {status: 502})
  await env.ARTICLES.put(key, bytes, {httpMetadata: {contentType: type}})
  // A withdrawal during the download may already have swept this prefix.
  if ((await active.first<string>('body_key')) !== parent) {
    await env.ARTICLES.delete(key)
    return missing()
  }
  return new Response(bytes, {headers})
}
