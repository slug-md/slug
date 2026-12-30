import {createHash, randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'
import {getPlatformProxy, unstable_splitSqlQuery} from 'wrangler'
import {countWrites} from '../scripts/count-writes'
import {verifyFixture} from '../staging/verification'
import readOnly, {type Stage} from '../staging/entry'
import fixture from '../staging/fixture'
import measure from '../staging/measure'
import sustained from '../staging/sustained'
import type {Env} from '../worker'
import {migrate} from './database'

vi.mock('vinext/server/pages-router-entry', () => ({default: {}}))

const origin = 'https://staging.example'
it.each(['direct', 'oldest'] as const)(
  'attributes reverse-order %s wakeups to the actual publisher and keeps status read-only',
  async scheduler => {
    const proxy = await getPlatformProxy<Required<Pick<Env, 'DB' | 'ARTICLES'>>>({
      configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
      persist: false,
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const {DB, ARTICLES} = proxy.env
      await migrate(DB)
      const schema = readFileSync(new URL('../staging/schema.sql', import.meta.url), 'utf8')
      await DB.batch(unstable_splitSqlQuery(schema).map(sql => DB.prepare(sql)))
      const token = randomBytes(32).toString('hex')
      const send = vi.fn<NonNullable<Env['IMPORTS']>['send']>()
      const stage = {
        DB,
        ARTICLES,
        ASSETS: {fetch: vi.fn()},
        IMPORTS: {send, metrics: vi.fn(), sendBatch: vi.fn()},
        FIXTURES: fixture,
        BENCH_HASH: createHash('sha256').update(token).digest('hex'),
        PUBLISHERS: 10,
        SCHEDULER: scheduler,
        CONCURRENCY: 2,
        PACKED: true as const,
      }
      const invoke = (path: string, secret = token) =>
        sustained.fetch(
          new Request(origin + '/__sustain/' + path + '/' + randomBytes(8).toString('hex'), {
            method: 'POST',
            headers: {Authorization: 'Bearer ' + secret},
          }),
          stage,
        )
      expect((await invoke('start/1/1', 'wrong')).status).toBe(404)
      expect((await invoke('start/11/1')).status).toBe(400)
      expect((await invoke('start/1/2')).status).toBe(409)
      const starts = await Promise.all([invoke('start/1/1'), invoke('start/1/1')])
      expect(starts.map(r => r.status).sort()).toEqual([200, 409])
      const second = await (await invoke('start/2/1')).json()
      expect(second).toMatchObject({
        owner: 2,
        round: 1,
        action: 'connect',
        enqueuedAt: expect.any(Number),
        reads: expect.any(Number),
      })
      expect((await invoke('start/1/2')).status).toBe(409)
      const owner = scheduler === 'direct' ? 2 : 1
      async function deliver(index: number) {
        const job = {
          body: send.mock.calls[index][0],
          attempts: 1,
          id: crypto.randomUUID(),
          timestamp: new Date(),
          ack: vi.fn(),
          retry: vi.fn(),
        }
        await sustained.queue(
          {
            messages: [job],
            queue: 'slug-community-staging-s10-imports',
            metadata: {metrics: {backlogCount: 1, backlogBytes: 100}},
            ackAll: vi.fn(),
            retryAll: vi.fn(),
          },
          stage,
        )
        expect(job.ack).toHaveBeenCalledOnce()
        return job.timestamp.getTime()
      }
      const sentAt = await deliver(1)
      expect((await invoke('start/' + (3 - owner) + '/2')).status).toBe(409)
      expect(await (await invoke('start/' + owner + '/2')).json()).toMatchObject({
        round: 2,
        action: 'sync',
        bodyFiles: 8,
        queued: 1,
      })
      const snapshot = await (await invoke('status/0/0')).json()
      expect(snapshot).toMatchObject({
        publishers: 10,
        scheduler,
        concurrency: 2,
        sources: expect.arrayContaining([
          expect.objectContaining({author_id: owner, indexed: 200, ready: 108}),
          expect.objectContaining({author_id: 3 - owner, indexed: 100, ready: 8}),
        ]),
        records: expect.arrayContaining([
          expect.objectContaining({
            action: 'consumer',
            owner,
            round: 1,
            backlogCount: 1,
            bodyFiles: 92,
            tracePath: log.mock.calls[0][0],
            attempts: 1,
            sentAt,
            claimedAt: expect.any(Number),
            reads: expect.any(Number),
            githubTimes: expect.arrayContaining([expect.any(Number)]),
          }),
        ]),
      })
      expect(await (await invoke('status/0/0')).json()).toEqual(snapshot)
      // The held message still names owner 1, now on round 2 with oldest
      // scheduling. Only owner 2's round 1 is due in that case.
      const heldSentAt = await deliver(0)
      expect(await (await invoke('status/0/0')).json()).toMatchObject({
        records: expect.arrayContaining([
          expect.objectContaining({owner: 3 - owner, round: 1, bodyFiles: 92, sentAt: heldSentAt}),
        ]),
      })
      expect(send).toHaveBeenCalledTimes(3)
    } finally {
      log.mockRestore()
      await proxy.dispose()
    }
  },
  20_000,
)

it('counts D1 rows read by first(), including writes returning rows, without re-executing SQL', async () => {
  const proxy = await getPlatformProxy<Pick<Env, 'DB'>>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  try {
    const {DB} = proxy.env
    await DB.prepare('CREATE TABLE sample (id INTEGER PRIMARY KEY, counter INTEGER)').run()
    await DB.prepare('INSERT INTO sample VALUES(1,0)').run()
    const tally = vi.fn()
    const db = countWrites(DB, tally)
    expect(await db.prepare('UPDATE sample SET counter=counter+1 WHERE id=1 RETURNING *').first()).toEqual({
      id: 1,
      counter: 1,
    })
    expect(tally).toHaveBeenCalledTimes(1)
    expect(tally.mock.calls[0][0]).toBeGreaterThan(0)
    expect(await db.prepare('SELECT counter FROM sample WHERE id=?').bind(1).first('counter')).toBe(1)
    expect(tally.mock.calls[1][1]).toBeGreaterThan(0)
    expect(await db.prepare('SELECT * FROM sample WHERE id=2').first('counter')).toBeNull()
    await expect(db.prepare('SELECT * FROM sample').first('missing')).rejects.toThrow('D1_COLUMN_NOTFOUND')
  } finally {
    await proxy.dispose()
  }
})

it('verifies concurrent fixtures with no live GitHub requests or shared counters', async () => {
  const deny = vi.fn(() => {
    throw Error('Unexpected network request')
  })
  vi.stubGlobal('fetch', deny)
  try {
    const lookup = (owner: string) =>
      verifyFixture(new Request(origin + '/auth/pages?owner=' + owner + '&repo=posts100'))
    const results = await Promise.all([lookup('writer1'), lookup('writer2')])
    for (const [index, response] of results.entries()) {
      expect(response.headers.get('X-GitHub-Gets')).toBe('3')
      expect(response.headers.get('X-GitHub-Tokens')).toBe('1')
      expect(await response.json()).toMatchObject({
        repoId: 1001 + index,
        ownerId: index + 1,
        owner: 'writer' + (index + 1),
      })
    }
    expect((await lookup('writer1')).headers.get('X-GitHub-Tokens')).toBe('0')
    expect((await lookup('another')).status).toBe(404)
    expect(deny).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('isolates staging mutations and excludes the entire benchmark from the read-only build', async () => {
  const token = randomBytes(32).toString('hex')
  const stage = {
    ...({} as Stage),
    BENCH_HASH: createHash('sha256').update(token).digest('hex'),
    PACKED: true,
    FIXTURES: {fetch: vi.fn()},
  }
  const url = origin + '/__bench/connect/100/0000000000000000'
  const post = {method: 'POST', headers: {Authorization: 'Bearer ' + token}}
  expect((await readOnly.fetch(new Request(url, post), stage)).status).toBe(405)
  expect((await measure.fetch(new Request(url, {method: 'POST'}), stage)).status).toBe(404)
  expect((await measure.fetch(new Request(url, {...post, method: 'GET'}), stage)).status).toBe(404)
  expect((await measure.fetch(new Request(url.replace('/100/', '/200/'), post), stage)).status).toBe(404)
  expect((await measure.fetch(new Request(origin + '/api/deployments', post), stage)).status).toBe(405)
  expect((await measure.fetch(new Request(origin + '/auth/login'), stage)).status).toBe(404)
  expect(stage.FIXTURES.fetch).not.toHaveBeenCalled()
})

it.each([1, 2])(
  'measures two queued 100-post imports with a batch size of %i',
  async batchSize => {
    const proxy = await getPlatformProxy<Required<Pick<Env, 'DB' | 'ARTICLES'>>>({
      configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
      persist: false,
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const {DB, ARTICLES} = proxy.env
      await migrate(DB)
      const schema = readFileSync(new URL('../staging/schema.sql', import.meta.url), 'utf8')
      await DB.batch(unstable_splitSqlQuery(schema).map(sql => DB.prepare(sql)))
      const token = randomBytes(32).toString('hex')
      const send = vi.fn<NonNullable<Env['IMPORTS']>['send']>()
      const stage = {
        DB,
        ARTICLES,
        ASSETS: {fetch: vi.fn()},
        IMPORTS: {send},
        FIXTURES: fixture,
        BENCH_HASH: createHash('sha256').update(token).digest('hex'),
        PACKED: true,
      }
      const post = {method: 'POST', headers: {Authorization: 'Bearer ' + token}}
      const invoke = (action: string) =>
        measure.fetch(new Request(origin + '/__bench/' + action + '/100/0000000000000000', post), stage)
      const deny = vi.fn(() => {
        throw Error('Unexpected network request')
      })
      vi.stubGlobal('fetch', deny)
      const connected = await (await invoke('connect')).json()
      expect(connected).toMatchObject({queued: 2, gets: 6, verification: 2, bodyFiles: 16, r2Puts: 16})
      expect((await invoke('tick')).status).toBe(404)
      expect(await (await invoke('status')).json()).toMatchObject({records: [], results: [{ready: 8}, {ready: 8}]})
      expect(send).toHaveBeenCalledTimes(2)
      const scriptName = 'slug-community-staging-q1'
      const queue = scriptName + '-imports'
      const jobs = send.mock.calls.map(([body]) => ({
        body,
        attempts: 1,
        id: crypto.randomUUID(),
        timestamp: new Date(),
        ack: vi.fn(),
        retry: vi.fn(),
      }))
      const batches = batchSize === 1 ? jobs.map(job => [job]) : [jobs]
      const metadata = {metrics: {backlogCount: 0, backlogBytes: 0}}
      await Promise.all(
        batches.map(messages => measure.queue({messages, queue, metadata, ackAll: vi.fn(), retryAll: vi.fn()}, stage)),
      )
      for (const job of jobs) {
        expect(job.ack).toHaveBeenCalledTimes(1)
        expect(job.retry).not.toHaveBeenCalled()
      }
      const done = await (await invoke('status')).json()
      const record = {
        action: 'consumer',
        attempts: 1,
        verification: 1,
        gets: 3,
        queued: 0,
        bodyFiles: 92,
        writes: expect.any(Number),
        r2Puts: 3,
        r2PackPuts: 3,
      }
      const source = {ready: 100, indexed: 100, failures: 0}
      expect(done).toMatchObject({records: [record, record], results: [source, source]})
      expect((await ARTICLES.list()).objects).toHaveLength(22)
      // Each message has its own counters, but the whole batch shares one CPU trace.
      expect(log).toHaveBeenCalledTimes(batches.length)
      await fixture.tail(
        log.mock.calls.map(message => ({
          scriptName,
          event: {queue, batchSize},
          eventTimestamp: 0,
          logs: [{timestamp: 0, level: 'log', message}],
          exceptions: [],
          diagnosticsChannelEvents: [],
          cpuTime: 10,
          wallTime: 20,
          outcome: 'ok',
          executionModel: 'stateless',
          truncated: false,
        })),
        stage,
      )
      const counts = await DB.prepare(
        `
      SELECT count(DISTINCT json_extract(i.record, '$.path')) AS jobs, count(DISTINCT c.path) AS invocations
      FROM staging_imports i JOIN staging_cpu c ON c.path=json_extract(i.record, '$.tracePath')
    `,
      ).first()
      expect(counts).toEqual({jobs: 2, invocations: batches.length})
      expect(deny).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      log.mockRestore()
      await proxy.dispose()
    }
  },
  20_000,
)
