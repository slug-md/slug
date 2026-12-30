import type {D1Database, R2Bucket} from '@cloudflare/workers-types'
import {handle, type Env} from '../worker'
import {imageResponse} from './media'

export type Stage = Pick<Env, 'DB' | 'ASSETS'> & ({ARTICLES: R2Bucket} | {BODIES: D1Database})

// The fixture has short text bodies only. Keep storage costs separate from
// the Community index, including trigger and secondary-index writes.
export function articles(stage: Stage, record: (n: number) => void) {
  if ('ARTICLES' in stage) return stage.ARTICLES
  const db = stage.BODIES
  return {
    async get(key: string) {
      const value = await db.prepare('SELECT body FROM objects WHERE id=?').bind(key).first<string>('body')
      return value === null ? null : new Response(value)
    },
    async put(key: string, value: string) {
      const result = await db.prepare('INSERT INTO objects VALUES (?,?)').bind(key, value).run()
      record(result.meta.rows_written)
    },
    async list({prefix, limit}: {prefix: string; limit: number}) {
      const {results} = await db
        .prepare('SELECT id AS key FROM objects WHERE id GLOB ? LIMIT ?')
        .bind(prefix + '*', limit + 1)
        .all()
      return {objects: results.slice(0, limit), truncated: results.length > limit}
    },
    async delete(keys: string[]) {
      const result = await db
        .prepare('DELETE FROM objects WHERE id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(keys))
        .run()
      record(result.meta.rows_written)
    },
  } as unknown as R2Bucket
}

export default {
  async fetch(request: Request, env: Stage) {
    const path = new URL(request.url).pathname
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {status: 405})
    if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n')
    if (
      path.startsWith('/__bench/') ||
      (path.startsWith('/article-media/') && !('ARTICLES' in env)) ||
      path.startsWith('/auth/') ||
      path === '/api/deployments'
    )
      return new Response(null, {status: 404})
    const response = await handle(request, {
      DB: env.DB,
      ASSETS: env.ASSETS,
      // Never issue network requests to synthetic publisher URLs, even on a cache miss.
      PAGES: {
        async fetch(request) {
          return imageResponse(request) ?? new Response(null, {status: 404})
        },
      },
      ARTICLES: articles(env, () => {}),
      COMMENTS: {
        async fetch(request) {
          if (new URL(request.url).pathname === '/auth/viewer') return Response.json({viewer: null})
          return new Response(null, {status: 404})
        },
      },
    })
    const copy = new Response(response.body, response)
    copy.headers.set('X-Robots-Tag', 'noindex, nofollow')
    return copy
  },
}
