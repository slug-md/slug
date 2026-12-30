// Disposable benchmark entry. Only the authenticated driver can advance
// a synthetic snapshot. The consumer sees the production message unchanged.
import {createHash} from 'node:crypto'
import type {MessageBatch, Queue, R2Bucket} from '@cloudflare/workers-types'
import type {Env} from '../worker'
import {consumeOldest, manageBlogs, type ImportJob} from '../worker/blogs'
import {consumeDirect} from './direct'
import {instrument} from './measure'

type Stage = Pick<Env, 'DB' | 'ASSETS'> & {
  BENCH_HASH: string
  PACKED: true
  PUBLISHERS: number
  SCHEDULER?: 'direct' | 'oldest'
  CONCURRENCY?: number
  ARTICLES: R2Bucket
  IMPORTS: Queue<ImportJob>
  FIXTURES: Env['COMMENTS']
}

async function status(stage: Stage) {
  const {DB, PUBLISHERS: publishers} = stage
  const [records, traces, sources] = await DB.batch<Record<string, unknown>>([
    DB.prepare('SELECT record FROM staging_imports'),
    DB.prepare('SELECT * FROM staging_cpu'),
    DB.prepare(`SELECT s.author_id, failures, lease_until, count(a.id) AS indexed, count(a.body_key) AS ready
      FROM blog_sources s LEFT JOIN blog_articles a ON a.source_repo_id=s.repo_id
      GROUP BY s.repo_id ORDER BY s.author_id`),
  ])
  return {
    publishers,
    ...(stage.SCHEDULER && {scheduler: stage.SCHEDULER, concurrency: stage.CONCURRENCY}),
    records: records.results.map(row => JSON.parse(String(row.record))),
    traces: traces.results,
    sources: sources.results,
  }
}

const nonce = () => '/__sustain/consumer/' + crypto.randomUUID().replaceAll('-', '').slice(0, 16)

export default {
  async queue(batch: MessageBatch<ImportJob>, stage: Stage) {
    const batchSize = batch.messages.length
    if (![1, 2].includes(batchSize)) throw Error('Unexpected batch')
    const startedAt = Date.now()
    const tracePath = nonce()
    const consume = stage.SCHEDULER === 'direct' ? consumeDirect : consumeOldest
    console.log(tracePath)
    await Promise.all(
      batch.messages.map(async message => {
        const {env, stats, setRound} = instrument(stage, 'consumer')
        // A wakeup can process a completely different publisher. Resolve the
        // simulated snapshot from the claimed source outside importer counts.
        let owner = 0
        let round = 0
        let claimedAt = 0
        await consume(message, env, async repoId => {
          claimedAt = Date.now()
          owner = repoId - 90_000
          const snapshot = await stage.DB.prepare('SELECT round FROM staging_publishers WHERE owner=?')
            .bind(owner)
            .first<number>('round')
          if (!snapshot) throw Error('Missing synthetic snapshot')
          round = snapshot
          setRound(round)
        })
        if (!round) return
        const record = {
          path: nonce(),
          tracePath,
          action: 'consumer',
          owner,
          round,
          startedAt,
          claimedAt,
          finishedAt: Date.now(),
          sentAt: message.timestamp.getTime(),
          attempts: message.attempts,
          batchSize,
          backlogCount: batch.metadata?.metrics?.backlogCount ?? null,
          ...stats,
        }
        const insert = stage.DB.prepare('INSERT INTO staging_imports VALUES (?,?,?)').bind(
          record.path,
          round * 100,
          JSON.stringify(record),
        )
        if (stats.queued || !stats.bodyFiles) await insert.run()
        else
          await stage.DB.batch([
            insert,
            stage.DB.prepare('UPDATE staging_publishers SET complete=1 WHERE owner=? AND round=?').bind(owner, round),
          ])
      }),
    )
  },
  async fetch(request: Request, stage: Stage) {
    const {origin, pathname: path} = new URL(request.url)
    const match = /^\/__sustain\/(status|start)\/(\d{1,2})\/(\d)\/[a-f0-9]{16}$/.exec(path)
    const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
    if (
      !match ||
      request.method !== 'POST' ||
      !token ||
      createHash('sha256').update(token).digest('hex') !== stage.BENCH_HASH
    )
      return new Response(null, {status: 404})
    const owner = Number(match[2])
    const round = Number(match[3])
    const headers = {'Cache-Control': 'no-store'}
    if (match[1] === 'status' && !owner && !round) return Response.json(await status(stage), {headers})
    if (match[1] !== 'start' || owner < 1 || owner > stage.PUBLISHERS || round < 1 || round > 5)
      return new Response(null, {status: 400})
    // An ambiguous HTTP failure must not cause the producer to run twice.
    const claim =
      round === 1
        ? stage.DB.prepare('INSERT OR IGNORE INTO staging_publishers VALUES (?,1,0)').bind(owner)
        : stage.DB.prepare(
            'UPDATE staging_publishers SET round=?, complete=0 WHERE owner=? AND round=? AND complete=1',
          ).bind(round, owner, round - 1)
    if (!(await claim.run()).meta.changes) return new Response(null, {status: 409})
    const action = round === 1 ? 'connect' : 'sync'
    const {env, stats} = instrument(stage, action, round)
    const startedAt = Date.now()
    await manageBlogs(
      env,
      origin,
      {id: owner, login: 'writer' + owner},
      action === 'connect' ? {action, repo: 'stream'} : {action, repoId: 90_000 + owner},
    )
    const record = {path, tracePath: path, action, owner, round, startedAt, finishedAt: Date.now(), ...stats}
    await stage.DB.prepare('INSERT INTO staging_imports VALUES (?,?,?)')
      .bind(path, round * 100, JSON.stringify(record))
      .run()
    return Response.json(record, {headers})
  },
}
