import type {Env} from '../worker'
import {articleImage} from '../worker/article-image'
import {digestHex} from '../worker/publication'
import {images} from './media'

// The importer stores image metadata only. Follow two readers opening the
// same three-image article on each site, then repeat to measure R2 hits.
export async function readMedia(env: Env, size: number): Promise<{bytes: number; count: number}> {
  if (!env.PAGES || !env.ARTICLES) throw new Error('Expected staging Pages and article storage.')
  const sites = [1, 2].map(id => 'https://writer' + id + '.example/posts' + size)
  const {results} = await env.DB.prepare(
    'SELECT body_hash, canonical_url FROM blog_articles WHERE canonical_url IN (?, ?) AND body_key IS NOT NULL',
  )
    .bind(...sites.map(site => site + '/posts/5'))
    .all<{body_hash: string; canonical_url: string}>()
  if (results.length !== sites.length) throw new Error('Missing staging articles for media reads.')

  const reads = results.flatMap(({body_hash, canonical_url}) => {
    const site = canonical_url.slice(0, -'/posts/5'.length)
    return images(5, site).map(async ({hash}) => {
      const response = await articleImage(env, '/article-media/' + body_hash + '/' + hash, false)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (
        response.status !== 200 ||
        response.headers.get('Content-Type') !== 'image/png' ||
        response.headers.get('X-Content-Type-Options') !== 'nosniff' ||
        response.headers.get('Cache-Control') !== 'private, no-cache' ||
        (await digestHex(bytes)) !== hash
      )
        throw new Error('Invalid staging image response (HTTP ' + response.status + ').')
      return bytes.byteLength
    })
  })
  const sizes = await Promise.all(reads)
  return {bytes: sizes.reduce((sum, bytes) => sum + bytes, 0), count: sizes.length}
}
