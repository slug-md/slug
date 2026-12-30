import {createHash, randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'
import {getPlatformProxy, unstable_splitSqlQuery} from 'wrangler'
import fixture from '../staging/fixture'
import {mixedSites} from '../staging/mix'
import mixed from '../staging/mixed'
import type {Env} from '../worker'
import {migrate} from './database'

vi.mock('vinext/server/pages-router-entry', () => ({default: {}}))

it.each([
  [1, 'primary', 403, 429],
  [2, 'secondary', 429, 429],
  [3, 'unavailable', 503, 503],
] as const)(
  'records owner %i’s %s fault and enforces the cooldown across queue and interactive work',
  async (owner, fault, upstream, status) => {
    const proxy = await getPlatformProxy<Required<Pick<Env, 'DB' | 'ARTICLES'>>>({
      configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
      persist: false,
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const network = vi.fn(() => {
      throw Error('Unexpected upstream request')
    })
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const {DB, ARTICLES} = proxy.env
      await migrate(DB)
      const schema = readFileSync(new URL('../staging/schema.sql', import.meta.url), 'utf8')
      await DB.batch(unstable_splitSqlQuery(schema).map(sql => DB.prepare(sql)))
      vi.stubGlobal('fetch', network)
      const token = randomBytes(32).toString('hex')
      const send = vi.fn<NonNullable<Env['IMPORTS']>['send']>()
      const stage = {
        DB,
        ARTICLES,
        ASSETS: {fetch: vi.fn()},
        IMPORTS: {send, metrics: vi.fn(), sendBatch: vi.fn()},
        FIXTURES: fixture,
        BENCH_HASH: createHash('sha256').update(token).digest('hex'),
        PACKED: true as const,
        SCENARIO: 'faults' as const,
      }
      const invoke = (action: string, id = 0, secret = token) =>
        mixed.fetch(
          new Request('https://staging.example/__mix/' + action + '/' + id + '/' + randomBytes(8).toString('hex'), {
            method: 'POST',
            headers: {Authorization: 'Bearer ' + secret},
          }),
          stage,
        )
      const snapshot = async () => (await invoke('status')).json()
      const sites = mixedSites(stage.SCENARIO)
      const [first, sibling] = sites.filter(s => s.owner === owner)
      const other = sites.find(s => s.owner === 4)!
      expect((await invoke('connect', first.repoId, '0'.repeat(64))).status).toBe(404)
      expect((await invoke('connect', 999999)).status).toBe(400)
      expect((await snapshot()).records).toEqual([])
      for (const site of [first, sibling, other]) expect((await invoke('connect', site.repoId)).status).toBe(200)
      expect((await invoke('connect', first.repoId)).status).toBe(409)
      expect(send).toHaveBeenCalledTimes(3)
      expect(send.mock.calls.every(([, opts]) => opts?.delaySeconds === 15)).toBe(true)

      // The wakeup names the second repository. D1 must choose the oldest
      // eligible source and still allow another installation to make progress.
      const messages = [1, 2].map(i => ({
        id: crypto.randomUUID(),
        body: send.mock.calls[i][0],
        attempts: 1,
        timestamp: new Date(),
        ack: vi.fn(),
        retry: vi.fn(),
      }))
      await mixed.queue(
        {
          messages,
          queue: 'slug-community-staging-xfaults-imports',
          metadata: {metrics: {backlogCount: 2, backlogBytes: 128}},
          ackAll: vi.fn(),
          retryAll: vi.fn(),
        },
        stage,
      )
      for (const message of messages) expect(message.ack).toHaveBeenCalledOnce()
      expect(failure).toHaveBeenCalledWith('Blog refresh failed', first.repoId, status)
      const after = await snapshot()
      const [failed, adjacent, healthy] = after.sources
      expect(failed).toMatchObject({repo_id: first.repoId, pending: 1, failures: 1, lease_until: 0})
      expect(failed.retry_after - failed.queue_checked_at).toBeGreaterThanOrEqual(fault === 'primary' ? 90_000 : 75_000)
      expect(adjacent.retry_after).toBe(status === 429 ? failed.retry_after : 0)
      expect(healthy).toMatchObject({repo_id: other.repoId, pending: 0, retry_after: 0})
      expect(after.faults).toEqual([{owner, repo_id: first.repoId, kind: fault}])
      expect(after.records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'consumer',
            repoId: first.repoId,
            tracePath: log.mock.calls[0][0],
            completed: [],
            bodyFiles: 0,
            checks: [expect.objectContaining({slot: failed.queue_checked_at, status, fault})],
            calls: expect.arrayContaining([
              expect.objectContaining({kind: 'repo', status: upstream, installationId: first.installationId}),
            ]),
          }),
          expect.objectContaining({action: 'consumer', repoId: other.repoId, completed: [other.repoId], bodyFiles: 92}),
        ]),
      )

      const probes: [string, number][] = [
        ['probeSync', first.repoId],
        ['probeConnect', first.repoId],
      ]
      if (status === 429) probes.push(['probeSync', sibling.repoId])
      for (const [action, id] of probes)
        expect(await (await invoke(action, id)).json()).toEqual({action, id, status: 429})
      const paused = await snapshot()
      expect(paused.records).toEqual(
        expect.arrayContaining(
          probes.map(([action, repoId]) =>
            expect.objectContaining({
              action,
              repoId,
              calls: [],
              checks: [],
              gets: 0,
              tokens: 0,
            }),
          ),
        ),
      )
      expect(await snapshot()).toEqual(paused)
      // A temporary upstream outage pauses this source, but an existing
      // sibling can still sync manually under the same installation.
      if (status === 503) {
        expect(await (await invoke('probeSync', sibling.repoId)).json()).toMatchObject({status: 200})
        expect((await snapshot()).records).toContainEqual(
          expect.objectContaining({action: 'probeSync', repoId: sibling.repoId, gets: 3, bodyFiles: 92}),
        )
      }
      expect(network).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      log.mockRestore()
      failure.mockRestore()
      await proxy.dispose()
    }
  },
  20_000,
)
