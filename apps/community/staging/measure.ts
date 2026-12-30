// Only the temporary benchmark build includes this entry point.
import {createHash} from 'node:crypto'
import {COMMUNITY_ARTICLES_DIR} from '@slug/contract'
import {countWrites} from '../scripts/count-writes'
import type {Env} from '../worker'
import {manageBlogs, refreshDue} from '../worker/blogs'
import readOnly, {articles, type Stage} from './entry'
import {pages} from './pages'
import {richPages} from './rich-pages'
import {readMedia} from './read-media'

type Benchmark = Stage & {
  BENCH_HASH: string
  PACKED: boolean
  FIXTURES: Env['COMMENTS']
}

async function run(stage: Benchmark, origin: string, action: string, size: number) {
  const {DB} = stage
  const stats = {
    writes: 0,
    bodyWrites: 0,
    gets: 0,
    tokens: 0,
    verification: 0,
    files: 0,
    bodyFiles: 0,
    cold: 0,
    r2Puts: 0,
    r2PackPuts: 0,
    r2Gets: 0,
    r2Lists: 0,
    r2Deletes: 0,
    r2Bytes: 0,
    sourceBytes: 0,
    mediaBytes: 0,
    mediaCount: 0,
  }
  const bucket = articles(stage, n => (stats.bodyWrites += n))
  const r2 = 'ARTICLES' in stage
  const encoder = new TextEncoder()
  const storage = r2
    ? ({
        async put(key: string, value: string | Uint8Array, options?: Parameters<typeof bucket.put>[2]) {
          const result = await bucket.put(key, value, options)
          if (!result) return result
          stats.r2Puts++
          if (key.endsWith('.pack')) stats.r2PackPuts++
          stats.r2Bytes += typeof value === 'string' ? encoder.encode(value).byteLength : value.byteLength
          return result
        },
        async get(key: string, options?: Parameters<typeof bucket.get>[1]) {
          stats.r2Gets++
          return bucket.get(key, options)
        },
        async list(options: Parameters<typeof bucket.list>[0]) {
          stats.r2Lists++
          return bucket.list(options)
        },
        async delete(key: string | string[]) {
          stats.r2Deletes += Array.isArray(key) ? key.length : 1
          return bucket.delete(key)
        },
      } as unknown as typeof bucket)
    : bucket
  const env: Env = {
    DB: countWrites(DB, n => (stats.writes += n)),
    ASSETS: stage.ASSETS,
    ARTICLES: storage,
    SINGLE_ARTICLE_OBJECTS: !r2 || !stage.PACKED,
    COMMENTS: {
      async fetch(request) {
        stats.verification++
        const response = await stage.FIXTURES.fetch(request)
        stats.gets += Number(response.headers.get('X-GitHub-Gets'))
        stats.tokens += Number(response.headers.get('X-GitHub-Tokens'))
        return response
      },
    },
    PAGES: {
      async fetch(request) {
        const response = (r2 ? richPages : pages)(request, action === 'edit')
        stats.sourceBytes += Number(response.headers.get('X-Source-Bytes'))
        stats.files++
        if (request.url.includes('/' + COMMUNITY_ARTICLES_DIR + '/')) stats.bodyFiles++
        stats.cold += Number(response.headers.get('X-Fixture-Generated'))
        return response
      },
    },
  }
  const repo = 'posts' + size
  const writers = [1, 2]
  // Advance the clock for the two completed sources only, outside importer accounting.
  if (action === 'poll' || action === 'edit')
    await DB.prepare('UPDATE blog_sources SET next_check=0 WHERE repo_id IN (?,?)')
      .bind(size * 10 + 1, size * 10 + 2)
      .run()
  const start = Date.now()
  if (action === 'warm') {
    await Promise.all(
      writers.map(async id => {
        const response = await env.PAGES!.fetch(
          new Request('https://writer' + id + '.example/' + repo + '/community.json'),
        )
        if (!response.ok) throw Error('Missing Pages fixture')
        await response.text()
      }),
    )
    const response = await env.COMMENTS.fetch(new Request(origin + '/auth/pages?owner=writer8&repo=' + repo))
    if (!response.ok) throw Error('Missing verification fixture')
    await response.text()
  } else if (action === 'media' || action === 'cached') {
    if (!r2) throw Error('Expected R2')
    const media = await readMedia(env, size)
    stats.mediaCount = media.count
    stats.mediaBytes = media.bytes
  } else if (action === 'connect') {
    await Promise.all(writers.map(id => manageBlogs(env, origin, {id, login: 'writer' + id}, {action, repo})))
  } else await refreshDue(env)
  const ms = Date.now() - start
  const {results} = await DB.prepare(
    `
    SELECT repo_id, failures, count(a.id) AS indexed, count(a.body_key) AS ready
    FROM blog_sources s LEFT JOIN blog_articles a ON a.source_repo_id=s.repo_id
    WHERE s.repo_id IN (?,?) GROUP BY s.repo_id ORDER BY s.repo_id
  `,
  )
    .bind(size * 10 + 1, size * 10 + 2)
    .all()
  return {action, size, r2, ms, ...stats, results}
}

export default {
  async fetch(request: Request, stage: Benchmark) {
    const {origin, pathname} = new URL(request.url)
    // Public readers must not prefill the private cold-cache measurements.
    if (pathname.startsWith('/article-media/')) return new Response(null, {status: 404})
    if (!pathname.startsWith('/__bench/')) return readOnly.fetch(request, stage)
    const match = /^\/__bench\/(warm|connect|tick|poll|edit|media|cached)\/(100|1000|10000)\/[a-f0-9]{16}$/.exec(
      pathname,
    )
    const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
    if (
      !match ||
      request.method !== 'POST' ||
      !token ||
      createHash('sha256').update(token).digest('hex') !== stage.BENCH_HASH
    )
      return new Response(null, {status: 404})
    try {
      return Response.json(await run(stage, origin, match[1], Number(match[2])), {
        headers: {'Cache-Control': 'no-store'},
      })
    } catch (error) {
      return Response.json({error: error instanceof Error ? error.message : 'Unknown'}, {status: 500})
    }
  },
}
