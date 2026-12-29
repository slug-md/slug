import {afterAll, beforeAll, beforeEach, expect, it, vi} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import worker, {type Env} from '../worker'
import {manageBlogs, refreshDue} from '../worker/blogs'
import {migrate} from './database'
import {deploymentIssuer} from './deployment-issuer'

vi.mock('vinext/server/pages-router-entry', () => ({default: {fetch: vi.fn()}}))

const origin = 'https://community.example'
const endpoint = origin + '/api/deployments'
const issuer = deploymentIssuer(origin)
const viewer = {id: 12, login: 'writer'}
const site = {
  ownerId: viewer.id,
  repoId: 37,
  owner: 'Writer',
  repo: 'Journal',
  baseUrl: 'https://writer.github.io/journal',
}
const manifest = {version: 1, ...site, articles: []}
const comments = vi.fn<Env['COMMENTS']['fetch']>()
const pages = vi.fn<NonNullable<Env['PAGES']>['fetch']>()
const keyFetch = vi.fn<typeof fetch>(async (url, init) => {
  const request = new Request(url, init)
  expect(request.url).toBe(issuer.url)
  expect(request.method).toBe('GET')
  expect(request.redirect).toBe('manual')
  expect(request.headers.has('authorization')).toBe(false)
  return Response.json(issuer.jwks)
})

let env: Env
let dispose: () => Promise<void>
beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, 'DB'>>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  dispose = proxy.dispose
  env = {
    DB: proxy.env.DB,
    ASSETS: {fetch: vi.fn()},
    COMMENTS: {fetch: comments},
    PAGES: {fetch: pages},
    DEPLOYMENT_ORIGIN: origin,
  }
  await migrate(env.DB)
  vi.stubGlobal('fetch', keyFetch)
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await dispose?.()
})
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM blog_sources').run()
  comments.mockReset().mockImplementation(async () => Response.json(site))
  pages.mockReset().mockImplementation(async () => Response.json(manifest))
  await manageBlogs(env, origin, viewer, {action: 'connect', repo: 'journal'})
  comments.mockClear()
  pages.mockClear()
})

function post(token: string, init: RequestInit = {}, url = endpoint) {
  return worker.fetch(
    new Request(url, {method: 'POST', ...init, headers: {Authorization: 'Bearer ' + token, ...init.headers}}),
    env,
  )
}

const state = () => env.DB.prepare('SELECT * FROM blog_sources').first()

it('keeps the bearer endpoint opt-in and separate from browser credentials, user content and other hosts', async () => {
  const before = await state()
  const token = await issuer.issue()
  expect((await worker.fetch(new Request(endpoint), {...env, DEPLOYMENT_ORIGIN: undefined})).status).toBe(404)
  expect((await post(token, {}, 'https://other.example/api/deployments')).status).toBe(404)
  expect((await post(token, {method: 'GET'})).status).toBe(405)
  expect((await post(token, {}, endpoint + '?repo=other')).status).toBe(400)
  expect((await post(token, {body: '{"url":"https://other.example"}'})).status).toBe(400)
  expect((await post(token, {headers: {Cookie: '__Host-slug=fake'}})).status).toBe(400)
  expect((await worker.fetch(new Request(endpoint, {method: 'POST'}), env)).status).toBe(401)
  expect((await post('x'.repeat(17000))).status).toBe(401)
  expect((await post(token, {}, origin + '/api/blogs')).status).toBe(403)
  expect(await state()).toEqual(before)
  expect(comments).not.toHaveBeenCalled()
  expect(pages).not.toHaveBeenCalled()
})

it('matches both GitHub subject formats, coalesces deliveries and pulls only from the verified site on a tick', async () => {
  const iat = Math.floor(Date.now() / 1000) - 15
  const token = await issuer.issue({iat})
  const results = await Promise.all([post(token), post(token, {body: '', headers: {'Content-Length': '0'}})])
  for (const result of results) expect(result.status).toBe(202)
  const queued = await state()
  expect(queued).toMatchObject({deployment_at: iat, deployment_run: '101/1'})
  expect(JSON.stringify(queued)).not.toContain(token)
  const immutable = await issuer.issue({
    iat: iat + 2,
    run_id: '102',
    event_name: 'workflow_dispatch',
    sub: 'repo:writer@12/journal@37:environment:github-pages',
  })
  expect((await post(immutable)).status).toBe(202)
  expect(await state()).toMatchObject({deployment_at: iat + 2, deployment_run: '102/1', next_check: queued!.next_check})
  expect(comments).not.toHaveBeenCalled()
  expect(pages).not.toHaveBeenCalled()
  await refreshDue(env)
  expect(comments.mock.calls[0][0].url).toBe(origin + '/auth/pages?owner=Writer&repo=Journal')
  expect(pages.mock.calls[0][0].url).toBe(site.baseUrl + '/community.json')
  const done = await state()
  expect(done!.next_check).toBeGreaterThan(Date.now())
  await post(token)
  await post(await issuer.issue({run_id: '102'}))
  await refreshDue(env)
  expect(await state()).toEqual(done)
  expect(comments).toHaveBeenCalledTimes(1)
  expect(pages).toHaveBeenCalledTimes(1)
  expect(keyFetch).toHaveBeenCalled()
})

it('rejects invalid signatures, stale tokens, foreign audiences and unexpected deployment contexts', async () => {
  const before = await state()
  const now = Math.floor(Date.now() / 1000)
  const other = deploymentIssuer(origin)
  expect((await post(await other.issue())).status).toBe(401)
  expect((await post('malformed')).status).toBe(401)
  for (const overrides of [
    {iss: 'https://other.example'},
    {aud: origin},
    {aud: [endpoint, 'another']},
    {exp: now - 30},
    {exp: undefined},
    {iat: now - 900},
    {iat: now + 90},
    {nbf: now + 90},
    {sub: 'repo:writer/journal:ref:refs/heads/main'},
    {sub: 'repo:writer@12/journal@38:environment:github-pages'},
    {environment: 'preview'},
    {repository_visibility: 'private'},
    {repository_owner: 'author'},
    {repository_id: '037'},
    {repository_owner_id: '9007199254740992'},
    {run_attempt: undefined},
    {run_id: 'abc'},
    {event_name: 'pull_request'},
    {event_name: 'pull_request_target'},
    {ref_type: 'tag'},
    {ref: 'refs/tags/main'},
    {workflow_ref: 'other/journal/.github/workflows/pages.yml@refs/heads/main'},
    {workflow_ref: 'writer/journal/.github/workflows/pages.yml@refs/heads/other'},
  ])
    expect((await post(await issuer.issue(overrides))).status, JSON.stringify(overrides)).toBe(401)
  expect(await state()).toEqual(before)
  expect(comments).not.toHaveBeenCalled()
  expect(pages).not.toHaveBeenCalled()
})

it('does not reveal, create or refresh a connection for another repository, account or host', async () => {
  const token = await issuer.issue()
  for (const field of [
    'author_id=42',
    'repo_id=51',
    "author_login='other'",
    "repo='other'",
    "community_origin='https://elsewhere.example'",
  ]) {
    const before = await state()
    await env.DB.prepare('UPDATE blog_sources SET ' + field).run()
    const other = await state()
    const response = await post(token)
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({accepted: true})
    expect(await state()).toEqual(other)
    await env.DB.prepare('UPDATE blog_sources SET author_id=?, repo_id=?, author_login=?, repo=?, community_origin=?')
      .bind(before!.author_id, before!.repo_id, before!.author_login, before!.repo, before!.community_origin)
      .run()
  }
  await manageBlogs(env, origin, viewer, {action: 'disconnect', repoId: 37})
  expect((await post(token)).status).toBe(202)
  expect(await state()).toBeNull()
  expect(comments).not.toHaveBeenCalled()
  expect(pages).not.toHaveBeenCalled()
})

it('keeps a notification that arrives during an older scheduled check', async () => {
  await env.DB.prepare('UPDATE blog_sources SET next_check=0').run()
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<Response>()
  pages.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  const previous = refreshDue(env)
  await started.promise
  expect((await post(await issuer.issue())).status).toBe(202)
  pending.resolve(new Response(null, {status: 404}))
  await previous
  expect(await state()).toMatchObject({next_check: 0, failures: 0})
  await refreshDue(env)
  expect(pages).toHaveBeenCalledTimes(2)
  expect((await state())!.next_check).toBeGreaterThan(Date.now())
})

it('leaves the normal periodic pull intact when the GitHub key service is unavailable', async () => {
  const before = await state()
  const token = await issuer.issue()
  // Expire the warm key cache and advance past the next hourly pull.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_610_000)
  try {
    keyFetch.mockResolvedValueOnce(new Response(null, {status: 503}))
    expect((await post(token)).status).toBe(503)
    expect(await state()).toEqual(before)
    await refreshDue(env)
    expect(comments).toHaveBeenCalledTimes(1)
    expect(pages).toHaveBeenCalledTimes(1)
    expect((await state())!.next_check).toBeGreaterThan(Date.now())
  } finally {
    clock.mockRestore()
  }
})
