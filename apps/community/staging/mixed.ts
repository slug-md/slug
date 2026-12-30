// Authenticated, disposable staging entry. The producer, queue consumer and
// recovery tick all call the production importer. No live upstream bindings.
import {createHash} from 'node:crypto'
import type {MessageBatch, Queue, R2Bucket} from '@cloudflare/workers-types'
import {HttpError} from '../src/model'
import type {Env} from '../worker'
import {consumeOldest, manageBlogs, refreshDue, type ImportJob} from '../worker/blogs'
import {instrument} from './measure'
import {mixedSite, mixedSites, type Scenario} from './mix'
import type {MixedCall} from './verification'

type Stage = Pick<Env, 'DB' | 'ASSETS'> & {
  BENCH_HASH: string
  PACKED: true
  SCENARIO: Scenario
  ARTICLES: R2Bucket
  IMPORTS: Queue<ImportJob>
  FIXTURES: Env['COMMENTS']
}
type Action = 'connect' | 'consumer' | 'tick' | 'probeSync' | 'probeConnect'
type Check = {
  repoId: number
  slot: number
  at: number
  finishedAt: number
  status: number
  fault?: string
  retryAfter?: number
}
const nonce = () => '/__mix/consumer/' + crypto.randomUUID().replaceAll('-', '').slice(0, 16)

async function status(stage: Stage) {
  const [records, traces, sources, faults] = await stage.DB.batch<Record<string, unknown>>([
    stage.DB.prepare('SELECT record FROM staging_imports'),
    stage.DB.prepare('SELECT * FROM staging_cpu'),
    stage.DB.prepare(`SELECT repo_id,author_id,repo,failures,lease_until,retry_after,next_check,queue_checked_at,
      EXISTS (SELECT 1 FROM blog_articles a WHERE a.source_repo_id=s.repo_id
        AND a.body_key IS NULL AND a.body_hash IS NOT NULL) AS pending
      FROM blog_sources s ORDER BY repo_id`),
    stage.DB.prepare('SELECT * FROM staging_mixed_faults ORDER BY owner'),
  ])
  return {
    scenario: stage.SCENARIO,
    sites: mixedSites(stage.SCENARIO),
    records: records.results.map(row => JSON.parse(String(row.record))),
    traces: traces.results,
    sources: sources.results,
    faults: faults.results,
  }
}

function measure(stage: Stage, action: Action, tracePath: string, startedAt: number) {
  const checks: Check[] = []
  const calls: MixedCall[] = []
  const sends: {repoId: number; at: number; delaySeconds: number}[] = []
  const automated = action === 'consumer' || action === 'tick'
  const {env, stats} = instrument(
    {
      ...stage,
      IMPORTS: {
        send(body, options) {
          // Only the fault experiment delays the initial delivery to let
          // every sibling connect before the first upstream error.
          const delaySeconds = action === 'connect' && stage.SCENARIO === 'faults' ? 15 : (options?.delaySeconds ?? 0)
          sends.push({repoId: body.repoId, at: Date.now(), delaySeconds})
          return stage.IMPORTS.send(body, {...options, delaySeconds})
        },
      },
      FIXTURES: {
        async fetch(request) {
          const params = new URL(request.url).searchParams
          const login = params.get('owner')!
          const site = mixedSite(login, params.get('repo')!)
          if (!site) throw Error('Unexpected fixture verification')
          const {repoId} = site
          const owner = Number(login.slice(6))
          const kind = ['primary', 'secondary', 'unavailable'][owner - 1]
          let fault
          if (stage.SCENARIO === 'faults' && automated && kind) {
            const result = await stage.DB.prepare('INSERT OR IGNORE INTO staging_mixed_faults VALUES (?,?,?)')
              .bind(owner, repoId, kind)
              .run()
            if (result.meta.changes) fault = kind
          }
          const at = Date.now()
          const response = await stage.FIXTURES.fetch(
            fault ? new Request(request, {headers: {'X-Mix-Fault': fault}}) : request,
          )
          const finishedAt = Date.now()
          calls.push(...JSON.parse(response.headers.get('X-Mix-Calls')!))
          // Use the persisted reservation, independent of RPC latency. Keep
          // this telemetry read outside the importer D1 totals.
          const slot = automated
            ? await stage.DB.prepare('SELECT queue_checked_at FROM blog_sources WHERE repo_id=?')
                .bind(repoId)
                .first<number>('queue_checked_at')
            : 0
          if (slot === null) throw Error('Missing D1 claim')
          checks.push({
            repoId,
            at,
            slot,
            finishedAt,
            status: response.status,
            fault,
            retryAfter: Number(response.headers.get('retry-after')) || undefined,
          })
          return response
        },
      },
    },
    action,
  )
  async function save(repoId: number | null, details: Record<string, unknown>) {
    const finishedAt = Date.now()
    // Immutable snapshots always require a continuation. A checked source
    // without a follow-up has committed its last copies. Validate against
    // final D1 counts, including any completions by refreshDue.
    const completed = automated
      ? checks.filter(c => c.status === 200 && !sends.some(s => s.repoId === c.repoId)).map(c => c.repoId)
      : []
    const path = action === 'consumer' ? nonce() : tracePath
    const record = {
      action,
      path,
      tracePath,
      repoId,
      startedAt,
      finishedAt,
      checks,
      calls,
      sends,
      completed,
      ...details,
      ...stats,
    }
    await stage.DB.prepare('INSERT INTO staging_imports VALUES (?,?,?)')
      .bind(path, stats.bodyFiles, JSON.stringify(record))
      .run()
  }
  return {env, save}
}

export default {
  async queue(batch: MessageBatch<ImportJob>, stage: Stage) {
    const batchSize = batch.messages.length
    if (![1, 2].includes(batchSize)) throw Error('Unexpected batch')
    const startedAt = Date.now()
    const tracePath = nonce()
    console.log(tracePath)
    await Promise.all(
      batch.messages.map(async message => {
        const {env, save} = measure(stage, 'consumer', tracePath, startedAt)
        let claimed: number | null = null
        let outcome = 'ack'
        await consumeOldest(
          {
            body: message.body,
            ack: () => message.ack(),
            retry: options => {
              outcome = 'retry'
              message.retry(options)
            },
          },
          env,
          async id => {
            claimed = id
          },
        )
        await save(claimed, {
          outcome,
          batchSize,
          attempts: message.attempts,
          sentAt: message.timestamp.getTime(),
          backlogCount: batch.metadata?.metrics?.backlogCount ?? null,
        })
      }),
    )
  },
  async fetch(request: Request, stage: Stage) {
    const {origin, pathname} = new URL(request.url)
    const m = /^\/__mix\/(status|connect|tick|probeSync|probeConnect)\/(\d{1,6})\/[a-f0-9]{16}$/.exec(pathname)
    const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
    if (
      !m ||
      request.method !== 'POST' ||
      !token ||
      createHash('sha256').update(token).digest('hex') !== stage.BENCH_HASH
    )
      return new Response(null, {status: 404})
    const action = m[1] as Action | 'status'
    const id = Number(m[2])
    const headers = {'Cache-Control': 'no-store'}
    if (action === 'status') return Response.json(await status(stage), {headers})
    const site = mixedSites(stage.SCENARIO).find(s => s.repoId === id)
    if ((action === 'tick' ? !id : !site) || (action.startsWith('probe') && stage.SCENARIO !== 'faults'))
      return new Response(null, {status: 400})
    const guard = await stage.DB.prepare('INSERT OR IGNORE INTO staging_mixed_actions VALUES (?)')
      .bind(action + '/' + id)
      .run()
    if (!guard.meta.changes) return new Response(null, {status: 409})
    const {env, save} = measure(stage, action, pathname, Date.now())
    let code = 200
    if (action === 'tick') await refreshDue(env)
    else {
      const viewer = {id: site!.owner, login: 'writer' + site!.owner}
      try {
        await manageBlogs(
          env,
          origin,
          viewer,
          action === 'probeSync'
            ? {action: 'sync', repoId: id}
            : {action: 'connect', repo: action === 'probeConnect' ? 'mixXL' : site!.repo},
        )
      } catch (e) {
        if (!(e instanceof HttpError) || !action.startsWith('probe')) throw e
        code = e.status
      }
    }
    await save(site?.repoId ?? null, {status: code})
    return Response.json({action, id, status: code}, {headers})
  },
}
