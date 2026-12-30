// Only the temporary benchmark build includes this entry point.
import {createHash} from 'node:crypto'
import type {Message, MessageBatch} from '@cloudflare/workers-types'
import {COMMUNITY_ARTICLES_DIR} from '@slug/contract'
import {countWrites} from '../scripts/count-writes'
import type {Env} from '../worker'
import {manageBlogs, refreshDue, type ImportJob} from '../worker/blogs'
import {consumeDirect} from './direct'
import readOnly, {articles, type Stage} from './entry'
import {pages} from './pages'
import {richPages} from './rich-pages'
import {readMedia} from './read-media'

type Benchmark = Stage & {
  BENCH_HASH: string
  PACKED: boolean
  IMPORTS?: Env['IMPORTS']
  FIXTURES: Env['COMMENTS']
}

export function instrument(stage: Benchmark, action: string, round?: number) {
  const {DB} = stage
  const stats = {
    githubTimes: [] as number[],
    sendBacklog: null as number | null,
    enqueuedAt: undefined as number | undefined,
    writes: 0,
    reads: 0,
    bodyWrites: 0,
    gets: 0,
    tokens: 0,
    verification: 0,
    queued: 0,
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
    DB: countWrites(DB, (writes, reads) => {
      stats.writes += writes
      stats.reads += reads
    }),
    ASSETS: stage.ASSETS,
    ARTICLES: storage,
    SINGLE_ARTICLE_OBJECTS: !r2 || !stage.PACKED,
    IMPORTS: stage.IMPORTS && {
      async send(body, options) {
        if (round) stats.enqueuedAt = Date.now()
        const sent = await stage.IMPORTS!.send(body, options)
        stats.sendBacklog = sent?.metadata?.metrics?.backlogCount ?? null
        stats.queued++
        return sent
      },
    },
    COMMENTS: {
      async fetch(request) {
        stats.verification++
        const response = await stage.FIXTURES.fetch(request)
        if (round) stats.githubTimes.push(...JSON.parse(response.headers.get('X-GitHub-Times') ?? '[]'))
        stats.gets += Number(response.headers.get('X-GitHub-Gets'))
        stats.tokens += Number(response.headers.get('X-GitHub-Tokens'))
        return response
      },
    },
    PAGES: {
      async fetch(request) {
        const response = (r2 ? richPages : pages)(request, action === 'edit', round)
        stats.sourceBytes += Number(response.headers.get('X-Source-Bytes'))
        stats.files++
        if (request.url.includes('/' + COMMUNITY_ARTICLES_DIR + '/')) stats.bodyFiles++
        stats.cold += Number(response.headers.get('X-Fixture-Generated'))
        return response
      },
    },
  }
  // Oldest-first consumers learn which publisher to simulate only after
  // their measured D1 claim. The snapshot is local to this one delivery.
  const setRound = (value: number) => {
    round = value
  }
  return {env, stats, r2, setRound}
}

async function run(stage: Benchmark, origin: string, action: string, size: number, job?: Message<ImportJob>) {
  const {DB} = stage
  const {env, stats, r2} = instrument(stage, action)
  const repo = 'posts' + size
  const writers = [1, 2]
  // Advance the clock for the two completed sources only, outside importer accounting.
  if (action === 'poll' || action === 'edit')
    await DB.prepare('UPDATE blog_sources SET next_check=0 WHERE repo_id IN (?,?)')
      .bind(size * 10 + 1, size * 10 + 2)
      .run()
  const startedAt = Date.now()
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
  } else if (job) await consumeDirect(job, env)
  else if (action !== 'status') await refreshDue(env)
  const finishedAt = Date.now()
  const {results} = await DB.prepare(
    `
    SELECT repo_id, failures, count(a.id) AS indexed, count(a.body_key) AS ready
    FROM blog_sources s LEFT JOIN blog_articles a ON a.source_repo_id=s.repo_id
    WHERE s.repo_id IN (?,?) GROUP BY s.repo_id ORDER BY s.repo_id
  `,
  )
    .bind(size * 10 + 1, size * 10 + 2)
    .all()
  if (action === 'status') {
    const records = await DB.prepare(
      "SELECT record FROM staging_imports WHERE posts=? ORDER BY json_extract(record, '$.startedAt')",
    )
      .bind(size)
      .all<{record: string}>()
    return {action, size, results, records: records.results.map(({record}) => JSON.parse(record))}
  }
  return {action, size, r2, ms: finishedAt - startedAt, startedAt, finishedAt, ...stats, results}
}

export default {
  async queue(batch: MessageBatch<ImportJob>, stage: Benchmark) {
    const batchSize = batch.messages.length
    if (!stage.IMPORTS || ![1, 2].includes(batchSize)) throw Error('Unexpected queue batch')
    const size = Math.floor(batch.messages[0].body.repoId / 10)
    if (![100, 1000, 10000].includes(size)) throw Error('Invalid benchmark size')
    // A tail trace measures the whole invocation. Keep one join key per
    // batch and an independent set of import counters for each source.
    const nonce = () => '/__bench/consumer/' + size + '/' + crypto.randomUUID().replaceAll('-', '').slice(0, 16)
    const tracePath = nonce()
    console.log(tracePath)
    await Promise.all(
      batch.messages.map(async job => {
        const {repoId} = job.body
        if (![size * 10 + 1, size * 10 + 2].includes(repoId)) throw Error('Invalid benchmark source')
        const path = nonce()
        const stats = await run(stage, '', 'consumer', size, job)
        const record = {
          path,
          tracePath,
          batchSize,
          repoId,
          attempts: job.attempts,
          sentAt: job.timestamp.getTime(),
          ...stats,
        }
        await stage.DB.prepare('INSERT INTO staging_imports VALUES (?,?,?)')
          .bind(path, size, JSON.stringify(record))
          .run()
      }),
    )
  },
  async fetch(request: Request, stage: Benchmark) {
    const {origin, pathname} = new URL(request.url)
    // Public readers must not prefill the private cold-cache measurements.
    if (pathname.startsWith('/article-media/')) return new Response(null, {status: 404})
    if (!pathname.startsWith('/__bench/')) return readOnly.fetch(request, stage)
    const match = /^\/__bench\/(warm|connect|tick|poll|edit|media|cached|status)\/(100|1000|10000)\/[a-f0-9]{16}$/.exec(
      pathname,
    )
    const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
    if (
      !match ||
      (match[1] === 'tick' && !!stage.IMPORTS) ||
      (match[1] === 'status' && !stage.IMPORTS) ||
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
