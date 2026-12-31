import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import worker, {type Env} from '../worker'
import {forum} from '../worker/forum'

vi.mock('../worker/server', () => ({renderPage: async () => new Response('Community')}))
vi.mock('../worker/forum', () => ({forum: vi.fn()}))

const origin = 'https://community.example'
const cookie = '__Host-slug=session'
const viewer = {id: 10, login: 'reader'}
const comments = vi.fn<Env['COMMENTS']['fetch']>()
const env: Env = {
  DB: {} as Env['DB'],
  ASSETS: {fetch: async () => new Response('Asset')},
  COMMENTS: {fetch: comments},
  MODERATOR_IDS: '27, 42, ,invalid,-1',
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  comments.mockReset().mockImplementation(async () => Response.json({viewer}))
  vi.mocked(forum).mockReset().mockResolvedValue({items: [], topics: [], next: null})
})
afterEach(() => vi.unstubAllGlobals())

function request(path: string, init?: RequestInit) {
  return worker.fetch(new Request(origin + path, init), env)
}
function post(body: string | null, headers: Record<string, string> = {}) {
  return request('/api/posts', {
    method: 'POST',
    headers: {origin, cookie, 'Content-Type': 'application/json; charset=utf-8', ...headers},
    body,
  })
}

it('allows public browsing without an identity lookup or external fetch', async () => {
  const page = await request('/')
  expect(page.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
  expect(await page.text()).toBe('Community')
  const feed = await request('/api/feed?viewer=42&demo=true', {
    headers: {Authorization: 'Bearer fake', cookie: 'unrelated=x; __Host-slug-embed=anonymous'},
  })
  expect(feed.headers.get('Cache-Control')).toContain('no-store')
  expect(await feed.json()).toMatchObject({items: [], viewer: null, moderator: false, demo: false})
  expect(comments).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('rejects unsupported methods and missing or foreign origins before consulting the session', async () => {
  expect((await request('/api/posts', {method: 'DELETE', headers: {cookie}})).status).toBe(405)
  expect((await request('/api/posts', {method: 'POST', headers: {cookie}})).status).toBe(403)
  expect((await post('{}', {origin: origin + '.invalid'})).status).toBe(403)
  expect(comments).not.toHaveBeenCalled()
  expect(forum).not.toHaveBeenCalled()
})

it('checks identity before writes and fails closed if the service cannot verify it', async () => {
  expect((await post('{"viewer":{"id":42}}', {cookie: ''})).status).toBe(401)
  expect((await post('{}', {cookie: 'slug-demo=river'})).status).toBe(401)
  comments.mockResolvedValueOnce(Response.json({viewer: null}))
  expect((await post('{}')).status).toBe(401)
  for (const invalid of [{id: '42'}, {id: -1}, {id: Number.MAX_SAFE_INTEGER + 1}, {login: true}, {login: '   '}]) {
    comments.mockResolvedValueOnce(Response.json({viewer: {...viewer, ...invalid}}))
    expect((await post('{}')).status).toBe(503)
  }
  comments.mockResolvedValueOnce(new Response('private details', {status: 403}))
  const failure = await post('{}')
  expect(failure.status).toBe(503)
  expect(await failure.text()).not.toContain('private details')
  expect(forum).not.toHaveBeenCalled()
})

it('passes only the verified identity and configured moderator IDs to the forum', async () => {
  const data = {title: 'Question', body: 'Hello!', viewer: {id: 42}, moderator: true}
  const id = crypto.randomUUID()
  vi.mocked(forum).mockResolvedValue({id})
  const response = await post(JSON.stringify(data), {
    Authorization: 'Bearer fake',
    'X-User-Id': '42',
    cookie: 'extra=unrelated; ' + cookie + '; __Host-slug-embed=other',
  })
  expect(await response.json()).toEqual({id})
  expect(comments).toHaveBeenCalledTimes(1)
  const [lookup] = comments.mock.calls[0]
  expect(lookup.url).toBe(origin + '/auth/viewer')
  expect(lookup.method).toBe('GET')
  expect(Object.fromEntries(lookup.headers)).toEqual({cookie})
  expect(forum).toHaveBeenCalledWith(env.DB, expect.any(URL), viewer, data, [27, 42])
  const profile = () => request('/api/viewer?moderator=true', {headers: {cookie}})
  comments.mockResolvedValueOnce(Response.json({viewer: {...viewer, credentials: 'private', moderator: true}}))
  expect(await (await profile()).json()).toEqual({viewer, moderator: false, demo: false})
  comments.mockResolvedValueOnce(Response.json({viewer: {...viewer, id: 42}}))
  expect(await (await profile()).json()).toMatchObject({moderator: true})
})

it('keeps the GitHub snapshot out of session JSON and allows only GitHub-hosted avatars', async () => {
  const avatarUrl = 'https://avatars.githubusercontent.com/u/10?v=4'
  const githubProfile = {
    avatarUrl,
    name: 'Reader',
    bio: 'Private override',
    website: 'https://blog.example/',
    observedAt: 100,
  }
  const session = () => request('/api/viewer', {headers: {cookie}}).then(result => result.json())
  comments.mockResolvedValueOnce(Response.json({viewer, githubProfile}))
  expect(await session()).toEqual({viewer: {...viewer, avatarUrl}, moderator: false, demo: false})
  comments.mockResolvedValueOnce(
    Response.json({viewer, githubProfile: {...githubProfile, avatarUrl: 'https://blog.example/image'}}),
  )
  expect(await session()).toEqual({viewer, moderator: false, demo: false})
})

it('validates object bodies, the exact media type and the actual UTF-8 byte length', async () => {
  for (const body of [null, '{', 'null', '[]', 'false']) expect((await post(body)).status).toBe(400)
  expect((await post('{}', {'Content-Type': 'application/jsonp'})).status).toBe(415)
  const large = JSON.stringify({body: '界'.repeat(70_000)})
  expect((await post(large, {'Content-Length': '1'})).status).toBe(413)
  expect(forum).not.toHaveBeenCalled()
})

it('passes through the original OAuth URL and cookie and returns redirects without following them', async () => {
  const path = '/auth/login?community=1&new=1'
  const location = 'https://github.com/login/oauth/authorize?state=example'
  const state = '__Host-slug-oauth=state; Secure; HttpOnly; Path=/'
  comments.mockResolvedValueOnce(new Response(null, {status: 302, headers: {Location: location, 'Set-Cookie': state}}))
  const response = await request(path, {headers: {cookie}})
  const [forwarded] = comments.mock.calls[0]
  expect(forwarded.url).toBe(origin + path)
  expect(forwarded.redirect).toBe('manual')
  expect(forwarded.headers.get('Cookie')).toBe(cookie)
  expect(response.status).toBe(302)
  expect(response.headers.get('Location')).toBe(location)
  expect(response.headers.get('Set-Cookie')).toBe(state)
  expect(forum).not.toHaveBeenCalled()
})

it('forwards embedded sign-in requests intact for validation by Comments', async () => {
  const body = {code: 'one-time', verifier: 'private'}
  comments.mockResolvedValueOnce(Response.json({ok: true}))
  await request('/auth/exchange', {
    method: 'POST',
    headers: {origin, 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  })
  const [forwarded] = comments.mock.calls[0]
  expect(forwarded.method).toBe('POST')
  expect(forwarded.headers.get('Origin')).toBe(origin)
  expect(await forwarded.json()).toEqual(body)
  expect(forum).not.toHaveBeenCalled()
})

it('preserves the iframe policy for hosted threads and keeps the identity endpoint internal', async () => {
  const policy = 'frame-ancestors https://blog.example'
  comments.mockResolvedValueOnce(new Response('Thread', {headers: {'Content-Security-Policy': policy}}))
  const response = await request('/thread/?embed=1')
  expect(response.headers.get('Content-Security-Policy')).toBe(policy)
  expect((await request('/auth/viewer', {headers: {cookie}})).status).toBe(404)
  expect(comments).toHaveBeenCalledTimes(1)
})

it('keeps Community asset requests separate from Comments and skips account lookups for both', async () => {
  const script = await request('/community-assets/client-AbCd1234.js', {headers: {cookie}})
  expect(await script.text()).toBe('Asset')
  expect(comments).not.toHaveBeenCalled()
  const path = '/assets/index-HdSJ3t1h.js'
  comments.mockResolvedValueOnce(new Response('Comments UI'))
  expect(await (await request(path, {headers: {cookie}})).text()).toBe('Comments UI')
  expect(comments).toHaveBeenCalledTimes(1)
  expect(comments.mock.calls[0][0].url).toBe(origin + path)
})

it.each(['/articles/', '/Articles/'])(
  'allows public %s routes when the identity service is unavailable',
  async prefix => {
    comments.mockResolvedValueOnce(new Response(null, {status: 503}))
    const page = await request(prefix + crypto.randomUUID() + '/maps', {headers: {cookie}})
    expect(page.status).toBe(200)
    expect(await page.text()).toBe('Community')
    expect(comments).toHaveBeenCalledOnce()
  },
)
