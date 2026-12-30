// Import only in the dedicated staging fixture Worker. Its Octokit clients
// use a local transport for both app and installation authentication.
import {AsyncLocalStorage} from 'node:async_hooks'
import {generateKeyPairSync} from 'node:crypto'
import {communityPages} from '../../comments/worker/github'
import {WorkerOctokit} from '../../comments/worker/octokit'
import type {Env} from '../../comments/worker/runtime'

interface Lookup {
  owner: string
  ownerId: number
  repo: string
  repoId: number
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
  lookup.times.push(Date.now())
  const {owner, ownerId, repo, repoId} = lookup
  const path = api + '/repos/' + owner + '/' + repo
  if (init.method === 'POST' && input === api + '/app/installations/' + repoId + '/access_tokens') {
    lookup.tokens++
    return Response.json({
      token: 'ghs_fixture',
      permissions: {pages: 'read'},
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    })
  }
  if (init.method === 'GET') {
    lookup.gets++
    if (input === path + '/installation') return Response.json({id: repoId})
    if (input === path)
      return Response.json({
        id: repoId,
        name: repo,
        owner: {id: ownerId, login: owner, type: 'User'},
        private: false,
        has_pages: true,
      })
    if (input === path + '/pages')
      return Response.json({public: true, html_url: 'https://' + owner + '.example/' + repo + '/'})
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
  const valid =
    repo === 'stream'
      ? /^writer(?:[1-9]|[1-4]\d|50)$/.test(owner)
      : /^writer[1-8]$/.test(owner) && /^posts(100|1000|10000)$/.test(repo)
  if (request.method !== 'GET' || url.pathname !== '/auth/pages' || url.searchParams.size !== 2 || !valid)
    return new Response(null, {status: 404})

  const ownerId = Number(owner.slice(6))
  const repoId = (repo === 'stream' ? 90_000 : Number(repo.slice(5)) * 10) + ownerId
  const lookup: Lookup = {owner, ownerId, repo, repoId, gets: 0, tokens: 0, times: []}
  privateKey ??= generateKeyPairSync('rsa', {modulusLength: 2048})
    .privateKey.export({type: 'pkcs8', format: 'pem'})
    .toString()
  // communityPages only needs the two app settings. No live bindings or secrets.
  const env = {GITHUB_APP_ID: '42', GITHUB_PRIVATE_KEY: privateKey} as Env
  const response = await current.run(lookup, () => communityPages(url, env))
  response.headers.set('X-GitHub-Gets', String(lookup.gets))
  response.headers.set('X-GitHub-Tokens', String(lookup.tokens))
  response.headers.set('X-GitHub-Times', JSON.stringify(lookup.times))
  return response
}
