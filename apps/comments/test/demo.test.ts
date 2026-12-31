import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import worker from '../worker'
import {discussionId, verifyArticle} from '../worker/github'
import type {Env} from '../worker/runtime'

vi.mock('../worker/github', () => ({verifyArticle: vi.fn(), discussionId: vi.fn()}))
vi.mock('../worker/session', () => ({getViewer: vi.fn(), threadState: vi.fn(async () => ({mapping: null}))}))

const key = 'a'.repeat(43)
const env = {DEMO_DISCUSSION_KEY: key} as Env
const host = 'https://comments.slug.md'
const local = 'http://localhost:8787'
const article = 'https://slug-md.github.io/demo/posts/%2541'
const query = new URLSearchParams({article, category: 'general'})
const endpoint = host + '/api/demo/discussion?' + query
const thread = local + '/api/thread?owner=slug-md&repo=demo&' + query
const authorization = 'Bearer ' + key
const call = (url = endpoint, auth = authorization, method = 'POST', config = env) =>
  worker.fetch(new Request(url, {method, headers: {Authorization: auth}}), config)

function verified(slug: string, repoId = 1519795280) {
  vi.mocked(verifyArticle).mockResolvedValue({
    repoId,
    recovery: {slug},
    category: 'general',
    identity: {canonicalUrl: article, decodedPath: '/demo/posts/%41'},
  } as Awaited<ReturnType<typeof verifyArticle>>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn())
  verified('slug-md')
})
afterEach(() => vi.unstubAllGlobals())

it('rejects unauthenticated or ambiguous resolver requests before contacting GitHub', async () => {
  for (const auth of ['', 'Bearer ' + 'b'.repeat(43), key, 'Bearer undefined']) {
    expect((await call(endpoint, auth)).status).toBe(403)
  }
  expect((await call(endpoint, authorization, 'POST', {} as Env)).status).toBe(403)
  expect((await call(endpoint.replace(host, local))).status).toBe(403)
  expect((await call(endpoint, authorization, 'DELETE')).status).toBe(405)
  for (const extra of ['&repo=other', '&category=other', '&article=x', '&create=true']) {
    expect((await call(endpoint + extra)).status).toBe(400)
  }
  expect(verifyArticle).not.toHaveBeenCalled()
  expect(discussionId).not.toHaveBeenCalled()
})

it('pins the repository and hosted installation before resolving any discussion', async () => {
  verified('slug-md', 42)
  expect((await call()).status).toBe(403)
  const [url] = vi.mocked(verifyArticle).mock.calls[0]
  expect(Object.fromEntries(url.searchParams)).toEqual({owner: 'slug-md', repo: 'demo', article, category: 'general'})
  verified('slug-md-dev')
  expect((await call()).status).toBe(403)
  expect(discussionId).not.toHaveBeenCalled()
})

it('never delegates anonymous writes or falls back to a local creator on configuration errors', async () => {
  verified('slug-md-dev')
  const signedOut = await worker.fetch(
    new Request(thread, {
      method: 'POST',
      headers: {origin: local, 'content-type': 'application/json'},
      body: JSON.stringify({action: 'comment', body: 'first'}),
    }),
    env,
  )
  expect(signedOut.status).toBe(401)
  expect((await worker.fetch(new Request(thread), {} as Env)).status).toBe(503)
  expect((await worker.fetch(new Request(thread.replace(local, 'https://other.example')), env)).status).toBe(403)
  expect(fetch).not.toHaveBeenCalled()
  expect(discussionId).not.toHaveBeenCalled()
})

it('fails closed on unavailable, mismatched or malformed hosted results', async () => {
  verified('slug-md-dev')
  for (const res of [
    Response.redirect('https://other.example'),
    new Response('bad JSON'),
    Response.json({article: article + '-other', discussion: 'wrong'}),
    Response.json({article, discussion: ''}),
    Response.json({article, discussion: 123}),
    Response.json({article}),
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(res)
    expect((await worker.fetch(new Request(thread), env)).status).toBe(503)
  }
  vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
  expect((await worker.fetch(new Request(thread), env)).status).toBe(503)
  for (const status of [403, 409, 422, 429, 503]) {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('private error', {status}))
    const res = await worker.fetch(new Request(thread), env)
    expect(res.status).toBe(status)
    expect(await res.text()).not.toContain('private error')
  }
  expect(discussionId).not.toHaveBeenCalled()
})
