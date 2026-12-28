import {generateKeyPairSync} from 'node:crypto'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import worker from '../worker'
import {resetAppCache} from '../worker/github'
import type {Env} from '../worker/runtime'

const origin = 'https://community.example'
const env: Env = {
  COMMUNITY_ORIGIN: origin,
  GITHUB_APP_ID: '42',
  GITHUB_PRIVATE_KEY: generateKeyPairSync('rsa', {modulusLength: 2048})
    .privateKey.export({type: 'pkcs8', format: 'pem'})
    .toString(),
  GITHUB_CLIENT_ID: 'client',
  GITHUB_CLIENT_SECRET: 'secret',
  SESSION_KEY: '',
  ASSETS: {fetch: vi.fn()},
  DB: {} as Env['DB'],
}
const repoPath = '/repos/octo/journal'
const installationPath = repoPath + '/installation'
const pagesPath = repoPath + '/pages'
const endpoint = origin + '/auth/pages?owner=octo&repo=journal'
const account = {id: 77, login: 'Octo', type: 'User'}
const repository = {id: 21, name: 'Journal', owner: account, private: false, has_pages: true, has_discussions: false}
const pages = {public: true, html_url: 'http://blog.example/Journ%61l/'}
const calls: Request[] = []
let responses: Record<string, () => Response>

beforeEach(() => {
  resetAppCache()
  calls.length = 0
  responses = {
    [installationPath]: () => Response.json({id: 38}),
    '/app/installations/38/access_tokens': () =>
      Response.json({
        token: 'ghs_fixture',
        permissions: {pages: 'read'},
        expires_at: new Date(Date.now() + 3600000).toISOString(),
      }),
    [repoPath]: () => Response.json(repository),
    [pagesPath]: () => Response.json(pages),
  }
  // Exercise the real app and installation Octokit clients without contacting GitHub.
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const req = new Request(url, init)
    calls.push(req)
    const target = new URL(req.url)
    if (target.origin !== 'https://api.github.com' || !responses[target.pathname]) throw new Error('Unexpected URL')
    return responses[target.pathname]()
  })
})
afterEach(() => {
  resetAppCache()
  vi.unstubAllGlobals()
})

function verify() {
  return worker.fetch(
    new Request(endpoint, {headers: {cookie: '__Host-slug=reader', Authorization: 'Bearer caller'}}),
    env,
  )
}

it('returns only verified public source identity using fresh Pages data without Discussions', async () => {
  const response = await verify()
  const source = {repoId: 21, ownerId: 77, owner: 'Octo', repo: 'Journal', baseUrl: 'https://blog.example/Journal'}
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(source)
  expect(response.headers.get('Cache-Control')).toContain('no-store')
  responses[pagesPath] = () => Response.json({...pages, html_url: 'https://octo.github.io/100%25/'})
  expect(await (await verify()).json()).toEqual({...source, baseUrl: 'https://octo.github.io/100%25'})
  const reads = calls.filter(req => req.method === 'GET')
  expect(reads.map(req => new URL(req.url).pathname)).toEqual([
    installationPath,
    repoPath,
    pagesPath,
    installationPath,
    repoPath,
    pagesPath,
  ])
  for (const req of reads) {
    expect(req.redirect).toBe('manual')
    expect(req.headers.has('cookie')).toBe(false)
    if (!req.url.endsWith('/installation')) expect(req.headers.get('authorization')).toContain('ghs_fixture')
  }
})

it('checks the configured origin, method and exact repository parameters before consulting GitHub', async () => {
  for (const COMMUNITY_ORIGIN of [undefined, origin + '.invalid', 'https://comments.example']) {
    expect((await worker.fetch(new Request(endpoint), {...env, COMMUNITY_ORIGIN})).status).toBe(403)
  }
  for (const method of ['POST', 'HEAD'])
    expect((await worker.fetch(new Request(endpoint, {method}), env)).status).toBe(405)
  for (const query of [
    'repo=journal',
    'owner=octo',
    'owner=octo&repo=..',
    'owner=octo&repo=journal%2Fextra',
    'owner=octo&repo=foo&repo=journal',
    'owner=octo&repo=journal&url=https://other.example',
    'owner=octo%20&repo=journal',
    'owner=octo&repo=' + 'a'.repeat(101),
  ]) {
    expect((await worker.fetch(new Request(origin + '/auth/pages?' + query), env)).status).toBe(400)
  }
  expect(calls).toHaveLength(0)
})

it('rejects non-public, ineligible or renamed sources without leaking repository details', async () => {
  for (const flags of [
    {private: true},
    {disabled: true},
    {visibility: 'internal'},
    {has_pages: false},
    {owner: {...account, type: 'Organization'}},
    {owner: {...account, login: 'renamed'}},
    {name: 'renamed'},
  ]) {
    responses[repoPath] = () => Response.json({...repository, ...flags, description: 'secret value'})
    const response = await verify()
    expect(response.status).toBe(422)
    expect(await response.text()).not.toContain('secret value')
  }
  expect(calls.some(req => req.url.endsWith('/pages'))).toBe(false)
})

it('treats incomplete or invalid identity data as a failed refresh', async () => {
  for (const fields of [
    {id: 0},
    {owner: {...account, id: '77'}},
    {owner: {...account, id: Number.MAX_SAFE_INTEGER + 1}},
  ]) {
    responses[repoPath] = () => Response.json({...repository, ...fields})
    expect((await verify()).status).toBe(502)
  }
  expect(calls.some(req => req.url.endsWith('/pages'))).toBe(false)
})

it('only allows a public Pages URL outside Community, without credentials, unsafe hosts, or path escapes', async () => {
  responses[pagesPath] = () => Response.json({...pages, public: false})
  expect((await verify()).status).toBe(422)
  for (const html_url of [
    'https://user:pass@blog.example/',
    'https://localhost./',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://blog.example:8443/',
    origin + '/journal/',
    origin + './',
    'https://blog.example/%2e%2e/',
    'https://blog.example/blog%2Fposts',
    'https://blog.example/?q=1',
  ]) {
    responses[pagesPath] = () => Response.json({...pages, html_url})
    expect((await verify()).status).toBe(422)
  }
})

it('distinguishes removed installations, repositories and Pages sites from incomplete data or transient errors', async () => {
  for (const path of [installationPath, repoPath, pagesPath]) {
    const original = responses[path]
    for (const [status, expected] of [
      [404, 422],
      [301, 422],
      [307, 502],
      [403, 502],
      [503, 502],
      [429, 429],
    ]) {
      responses[path] = () =>
        Response.json({message: 'private upstream details'}, {status, headers: {Location: 'https://other.example/'}})
      const response = await verify()
      expect(response.status).toBe(expected)
      expect(await response.text()).not.toContain('private upstream details')
    }
    responses[path] = () => Response.json({})
    expect((await verify()).status).toBe(502)
    responses[path] = original
  }
})
