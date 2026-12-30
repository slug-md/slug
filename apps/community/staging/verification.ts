// Import only in the dedicated staging fixture Worker. Its Octokit clients
// use a local transport for both app and installation authentication.
import {AsyncLocalStorage} from 'node:async_hooks'
import {generateKeyPairSync} from 'node:crypto'
import {communityPages} from '../../comments/worker/github'
import {githubBackoff, WorkerOctokit} from '../../comments/worker/octokit'
import type {Env} from '../../comments/worker/runtime'
import {mixedSite} from './mix'

export interface MixedCall {
  at: number
  kind: 'installation' | 'token' | 'repo' | 'pages'
  status: number
  installationId: number
  repoId: number
}

interface Lookup {
  owner: string
  ownerId: number
  repo: string
  repoId: number
  installationId: number
  fault: string | null
  calls?: MixedCall[]
  gets: number
  tokens: number
  times: number[]
}

const current = new AsyncLocalStorage<Lookup>()
const api = 'https://github.invalid'
let privateKey: string | undefined

async function fixtureFetch(input: string, init: RequestInit) {
  const lookup = current.getStore()
  if (!lookup) throw new Error('Missing staging lookup.')
  const at = Date.now()
  lookup.times.push(at)
  const {owner, ownerId, repo, repoId, installationId, calls, fault} = lookup
  function result(kind: MixedCall['kind'], data: unknown, status = 200, headers?: HeadersInit) {
    calls?.push({at, kind, status, installationId, repoId})
    return Response.json(data, {status, headers})
  }
  const path = api + '/repos/' + owner + '/' + repo
  if (init.method === 'POST' && input === api + '/app/installations/' + installationId + '/access_tokens') {
    lookup.tokens++
    return result('token', {
      token: 'ghs_fixture_' + installationId,
      permissions: {pages: 'read'},
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    })
  }
  if (init.method === 'GET') {
    lookup.gets++
    if (input === path + '/installation') return result('installation', {id: installationId})
    if (input === path) {
      if (fault === 'primary')
        return result('repo', {message: 'API rate limit exceeded'}, 403, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(Math.ceil(at / 1000) + 90),
        })
      if (fault === 'secondary')
        return result('repo', {message: 'Secondary rate limit exceeded'}, 429, {'retry-after': '75'})
      if (fault === 'unavailable') return result('repo', {message: 'Service unavailable'}, 503, {'retry-after': '75'})
      return result('repo', {
        id: repoId,
        name: repo,
        owner: {id: ownerId, login: owner, type: 'User'},
        private: false,
        has_pages: true,
      })
    }
    if (input === path + '/pages')
      return result('pages', {public: true, html_url: 'https://' + owner + '.example/' + repo + '/'})
  }
  throw new Error('Unexpected staging request.')
}

// Set defaults on the request itself so Octokit's internal token requests
// inherit the same transport. No fallthrough to fetch, even on a cache miss.
WorkerOctokit.plugins = [
  ...WorkerOctokit.plugins,
  client => ({request: client.request.defaults({baseUrl: api, request: {fetch: fixtureFetch}})}),
]

export async function verifyFixture(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const owner = url.searchParams.get('owner') ?? ''
  const repo = url.searchParams.get('repo') ?? ''
  const mixed = mixedSite(owner, repo)
  const valid =
    mixed ||
    (repo === 'stream'
      ? /^writer(?:[1-9]|[1-4]\d|50)$/.test(owner)
      : /^writer[1-8]$/.test(owner) && /^posts(100|1000|10000)$/.test(repo))
  if (request.method !== 'GET' || url.pathname !== '/auth/pages' || url.searchParams.size !== 2 || !valid)
    return new Response(null, {status: 404})

  const ownerId = Number(owner.slice(6))
  const repoId = mixed?.repoId ?? (repo === 'stream' ? 90_000 : Number(repo.slice(5)) * 10) + ownerId
  const lookup: Lookup = {
    owner,
    ownerId,
    repo,
    repoId,
    installationId: mixed?.installationId ?? repoId,
    fault: mixed ? request.headers.get('X-Mix-Fault') : null,
    calls: mixed ? [] : undefined,
    gets: 0,
    tokens: 0,
    times: [],
  }
  privateKey ??= generateKeyPairSync('rsa', {modulusLength: 2048})
    .privateKey.export({type: 'pkcs8', format: 'pem'})
    .toString()
  // communityPages only needs the two app settings. No live bindings or secrets.
  const env = {GITHUB_APP_ID: '42', GITHUB_PRIVATE_KEY: privateKey} as Env
  const response = await current
    .run(lookup, () => communityPages(url, env))
    .catch(error => {
      // Match the Comments Worker's response mapping after the real
      // verifier and Octokit request hooks have processed the upstream error.
      const backoff = githubBackoff(error)
      if (!mixed || !backoff) throw error
      return Response.json(
        {error: 'Simulated GitHub backoff.'},
        {status: backoff.status, headers: {'Retry-After': String(backoff.seconds)}},
      )
    })
  if (lookup.calls) response.headers.set('X-Mix-Calls', JSON.stringify(lookup.calls))
  response.headers.set('X-GitHub-Gets', String(lookup.gets))
  response.headers.set('X-GitHub-Tokens', String(lookup.tokens))
  response.headers.set('X-GitHub-Times', JSON.stringify(lookup.times))
  return response
}
