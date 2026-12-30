import {createHash} from 'node:crypto'
import {expect, it, vi} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {imageResponse, images} from '../staging/media'
import {readMedia} from '../staging/read-media'
import type {Env} from '../worker'
import {migrate} from './database'

it('loads and verifies six images from fixture Pages once, then reads only local R2', async () => {
  const proxy = await getPlatformProxy<Required<Pick<Env, 'DB' | 'ARTICLES'>>>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  try {
    const {DB, ARTICLES} = proxy.env
    const fetch = vi.fn(async (request: Request) => imageResponse(request) ?? new Response(null, {status: 404}))
    const env: Env = {DB, ARTICLES, PAGES: {fetch}, COMMENTS: {fetch: vi.fn()}, ASSETS: {fetch: vi.fn()}}
    await migrate(DB)
    await expect(readMedia(env, 100)).rejects.toThrow('Missing staging articles')
    for (const id of [1, 2]) {
      const site = 'https://writer' + id + '.example/posts100'
      const url = site + '/posts/5'
      const key = 'article-' + id + '.media'
      const body = JSON.stringify({canonicalUrl: url, images: images(5, site)})
      const hash = createHash('sha256').update(body).digest('hex')
      await ARTICLES.put(key, body)
      await DB.prepare(
        `
        INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, created_at, body_hash, body_key)
        VALUES (?, ?, ?, ?, ?, 'Map', '', 0, ?, ?)
      `,
      )
        .bind(crypto.randomUUID(), 1000 + id, url, id, 'writer' + id, hash, key)
        .run()
    }
    const first = await readMedia(env, 100)
    expect(first.count).toBe(6)
    expect(first.bytes).toBeGreaterThan(600_000)
    expect(fetch).toHaveBeenCalledTimes(6)
    expect((await ARTICLES.list()).objects).toHaveLength(8)
    expect(await readMedia(env, 100)).toEqual(first)
    expect(fetch).toHaveBeenCalledTimes(6)
    const key = 'article-1.media/' + images(5, 'https://writer1.example/posts100')[0].hash
    await ARTICLES.put(key, 'incorrect', {httpMetadata: {contentType: 'image/png'}})
    await expect(readMedia(env, 100)).rejects.toThrow('Invalid staging image')
  } finally {
    await proxy.dispose()
  }
})
