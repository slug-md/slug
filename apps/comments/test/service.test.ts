import {MANIFEST_MAX_BYTES, serializeCommentsManifest} from '@slug/contract'
import {validate} from '@octokit/graphql-schema'
import {afterEach, beforeAll, afterAll, beforeEach, it, expect, vi} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resetAppCache} from '../worker/github'
import {WorkerOctokit} from '../worker/octokit'
import worker from '../worker'
import type {Env} from '../worker/runtime'

const github = vi.hoisted(() => ({
  graphql: vi.fn(),
  onCreate: vi.fn(),
  render: vi.fn(),
  user: vi.fn(),
  userGraph: vi.fn(),
  appOptions: [] as unknown[],
}))
vi.mock('@octokit/core', () => ({
  Octokit: class {
    static plugin() {
      return this
    }
    static defaults() {
      return this
    }
    graphql = github.userGraph
    async request(route: string, params: unknown) {
      if (route === 'POST /markdown') return github.render(params)
      expect(route).toBe('GET /user')
      return {data: github.user()}
    }
  },
}))
vi.mock('@octokit/app', () => ({
  App: class {
    readonly slug: string
    constructor(options: {appId: string}) {
      github.appOptions.push(options)
      this.slug = options.appId === '1138292' ? 'slug-md-dev' : options.appId === '6299964' ? 'slug-md' : 'slug'
    }
    octokit = {
      request: async (route: string) => {
        expect(route).toBe('GET /repos/{owner}/{repo}/installation')
        return {data: {id: 1, app_slug: this.slug}}
      },
    }
    async getInstallationOctokit() {
      return {
        graphql: (query: string, args: unknown) => github.graphql(query, args, this.slug),
        request: async (route: string, {repo}: {repo: string}) => {
          expect(route).toBe('GET /repos/{owner}/{repo}/pages')
          return {data: {html_url: repo === 'demo' ? demoBase : 'https://blog.example/journal'}}
        },
      }
    }
  },
}))
let env: Env
let dispose: () => Promise<void>
const article = 'https://blog.example/journal/posts/%2541'
const origin = 'https://comments.example'
const params = new URLSearchParams({owner: 'octo', repo: 'journal', article})
const manifest = (category = 'general') => ({
  version: 1,
  category,
  articles: {'/journal/posts/%41': {title: 'A [link]', description: '@user\n# title'}},
})
const endpoint = origin + '/api/thread?' + params
const demoBase = 'https://slug-md.github.io/demo'
const demoRepoId = 1519795280
let cookie = ''
let remoteId: string | null
let creates: number

let oauthCalls: number
const post = (data: Record<string, unknown>, url = endpoint) =>
  worker.fetch(
    new Request(url, {
      method: 'POST',
      headers: {origin, cookie, 'content-type': 'application/json'},
      body: JSON.stringify(data),
    }),
    env,
  )
async function testDatabase() {
  const proxy = await getPlatformProxy<Env>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  const {DB} = proxy.env
  const sql = ['0001_comments.sql', '0002_creation_lease.sql', '0003_embed_sessions.sql']
    .map(file => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
    .join('\n')
  await DB.batch(
    sql
      .split(';')
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => DB.prepare(s)),
  )
  return proxy
}
beforeAll(async () => {
  const proxy = await testDatabase()
  dispose = proxy.dispose
  env = {
    ...proxy.env,
    DB: proxy.env.DB,
    GITHUB_APP_ID: '1',
    GITHUB_CLIENT_ID: 'client',
    GITHUB_CLIENT_SECRET: 'secret',
    GITHUB_PRIVATE_KEY: 'key',
    SESSION_KEY: Buffer.alloc(32, 1).toString('base64'),
  }
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await dispose?.()
})
beforeEach(async () => {
  await env.DB.batch(['threads', 'sessions', 'oauth_states'].map(table => env.DB.prepare('DELETE FROM ' + table)))
  remoteId = null
  creates = 0
  resetAppCache()
  oauthCalls = 0
  cookie = ''
  github.graphql.mockReset()
  github.onCreate.mockReset()
  github.userGraph.mockReset()
  github.user.mockReset().mockReturnValue({
    login: 'reader',
    id: 12345,
    name: 'Sam Reader',
    bio: 'Reading and writing.',
    blog: 'https://reader.example/',
    avatar_url: 'https://avatars.githubusercontent.com/u/12345',
    email: 'private@reader.example',
    location: 'Private location',
  })
  github.graphql.mockImplementation(async (q: string, args, appSlug) => {
    if (q.includes('discussionCategories('))
      return {
        repository: {
          id: 'repo',
          databaseId: args.repo === 'demo' ? demoRepoId : 3,
          isPrivate: false,
          hasDiscussionsEnabled: true,
          discussionCategories: {
            nodes: [
              {slug: 'general', id: 'category'},
              {slug: 'custom', id: 'special'},
            ],
          },
        },
      }
    if (q.includes('discussions(first:100'))
      return {
        repository: {
          discussions: {
            nodes: remoteId
              ? [
                  {
                    id: remoteId,
                    title: '/journal/posts/%41',
                    author: {__typename: 'Bot', login: 'slug[bot]'},
                    body: '<' + article + '>',
                  },
                ]
              : [],
            pageInfo: {hasNextPage: false},
          },
        },
      }
    if (q.includes('createDiscussion(')) {
      creates++
      await github.onCreate(appSlug)
      remoteId = 'thread'
      return {createDiscussion: {discussion: {id: remoteId}}}
    }
    return {
      node: {
        id: 'thread',
        category: {id: 'category'},
        repository: {id: 'repo'},
        comments: {nodes: [], pageInfo: {hasNextPage: false}},
      },
    }
  })
  github.userGraph.mockImplementation(async (q: string, args) => {
    if (q.includes('update:')) return {update: {subject: {id: args.input.subjectId}}}
    if (q.includes('replyTo{id}')) {
      const thread = {id: args.id === 'foreign' ? 'other' : 'thread', repository: {id: 'repo'}}
      return {node: args.id === 'thread' ? thread : {discussion: thread}}
    }
    return github.graphql(q, args)
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === 'https://github.com/login/oauth/access_token') {
        oauthCalls++
        return Response.json({
          access_token: 'secret-access',
          refresh_token: 'secret-refresh',
          expires_in: oauthCalls === 1 ? 1 : 3600,
        })
      }
      expect(url).toBe('https://blog.example/journal/comments.json')
      return Response.json(manifest())
    }),
  )
})
async function login(config = env, site = origin, query = params) {
  const start = await worker.fetch(new Request(site + '/auth/login?' + query), config)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')
  const callback = new Request(site + '/auth/callback?code=ok&state=' + state, {
    headers: {cookie: start.headers.get('set-cookie')!.split(';')[0]!},
  })
  const signed = await worker.fetch(callback, config)
  expect(signed.status).toBe(303)
  cookie = signed.headers
    .getSetCookie()
    .find(s => s.startsWith(site.startsWith('http:') ? 'slug=' : '__Host-slug='))!
    .split(';')[0]!
  return callback
}
it.each(['fr', 'zh-Hant', 'invalid'])('keeps only a supported thread language through sign-in (%s)', async lang => {
  const start = await worker.fetch(new Request(origin + '/auth/login?' + params + '&lang=' + lang), env)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')
  const signed = await worker.fetch(
    new Request(origin + '/auth/callback?code=ok&state=' + state, {
      headers: {cookie: start.headers.get('set-cookie')!.split(';')[0]!},
    }),
    env,
  )
  const destination = new URL(signed.headers.get('location')!, origin)
  expect(destination.pathname).toBe('/thread/')
  expect(destination.searchParams.get('lang')).toBe(lang === 'invalid' ? null : lang)
})

const community = 'https://community.example'
const postId = 'af9e0e8b-7323-4a74-9979-d9f167c66f0c'
const reader = '/articles/' + postId + '/' + encodeURIComponent('café-日本語')
it.each([
  ['', '/'],
  ['&new=1', '/?new=1'],
  ['&following=1', '/following'],
  ['&bookmarks=1', '/bookmarks'],
  ['&topics=1', '/topics'],
  ['&topic=web-dev', '/topics/web-dev'],
  ['&topic=web-dev&new=1', '/new?topic=web-dev'],
  ['&profile=123', '/users/123'],
  ['&post=' + postId, '/?post=' + postId],
  ['&reader=' + encodeURIComponent(reader), reader + '#comments'],
])('returns to the originating community page after sign-in (%s)', async (suffix, destination) => {
  const config = {...env, COMMUNITY_ORIGIN: community}
  const start = await worker.fetch(new Request(community + '/auth/login?community=1' + suffix), config)
  expect(start.status).toBe(302)
  const query = new URL(start.headers.get('location')!).searchParams
  expect(query.get('redirect_uri')).toBe(community + '/auth/callback')
  const callback = (host: string) =>
    worker.fetch(
      new Request(host + '/auth/callback?code=ok&state=' + query.get('state'), {
        headers: {cookie: start.headers.get('set-cookie')!.split(';')[0]!},
      }),
      config,
    )
  expect((await callback(origin)).status).toBe(400)
  expect(oauthCalls).toBe(0)
  const signed = await callback(community)
  expect(signed.status).toBe(303)
  expect(signed.headers.get('location')).toBe(destination)
  const session = signed.headers
    .getSetCookie()
    .find(s => s.startsWith('__Host-slug='))!
    .split(';')[0]!
  const viewer = () => worker.fetch(new Request(community + '/auth/viewer', {headers: {cookie: session}}), config)
  const identity = await viewer()
  expect(identity.headers.get('cache-control')).toContain('no-store')
  expect(await identity.json()).toEqual({
    viewer: {id: 12345, login: 'reader'},
    githubProfile: {
      name: 'Sam Reader',
      bio: 'Reading and writing.',
      website: 'https://reader.example/',
      avatarUrl: 'https://avatars.githubusercontent.com/u/12345',
      observedAt: expect.any(Number),
    },
  })
  expect(oauthCalls).toBe(1)
  expect(github.user).toHaveBeenCalledTimes(1)
  expect(github.graphql).not.toHaveBeenCalled()
  expect(github.userGraph).not.toHaveBeenCalled()
  const logout = new Request(community + '/auth/logout', {
    method: 'POST',
    headers: {origin: community, cookie: session},
  })
  expect((await worker.fetch(logout, config)).status).toBe(200)
  expect(await (await viewer()).json()).toEqual({viewer: null})
})

it('treats absent and unknown first-party cookies as signed out on the local Community binding', async () => {
  const local = 'http://127.0.0.1:8788'
  const config = {...env, COMMUNITY_ORIGIN: local}
  for (const value of ['', 'slug=unknown']) {
    const request = new Request(local + '/auth/viewer', {headers: {cookie: value}})
    const response = await worker.fetch(request, config)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(await response.json()).toEqual({viewer: null})
  }
  for (const method of ['HEAD', 'POST']) {
    expect((await worker.fetch(new Request(local + '/auth/viewer', {method}), config)).status).toBe(405)
  }
  expect(oauthCalls).toBe(0)
  expect(github.user).not.toHaveBeenCalled()
})

it('requires HTTPS on a non-loopback Community origin even when explicitly configured', async () => {
  const insecure = 'http://community.example'
  for (const path of ['/auth/viewer', '/auth/pages?owner=octo&repo=journal', '/auth/login?community=1']) {
    const request = new Request(insecure + path)
    expect((await worker.fetch(request, {...env, COMMUNITY_ORIGIN: insecure})).status).toBe(403)
  }
})

it('does not retain GitHub profile defaults for standalone Comments sessions', async () => {
  await login()
  const response = await worker.fetch(new Request(origin + '/auth/viewer', {headers: {cookie}}), {
    ...env,
    COMMUNITY_ORIGIN: origin,
  })
  expect(await response.json()).toEqual({viewer: {id: 12345, login: 'reader'}})
})

it('keeps absent public profile fields nullable without falling back to private account data', async () => {
  github.user.mockReturnValueOnce({id: 12345, login: 'reader', bio: null, email: 'private@reader.example'})
  const config = {...env, COMMUNITY_ORIGIN: origin}
  await login(config)
  const response = await worker.fetch(new Request(origin + '/auth/viewer', {headers: {cookie}}), config)
  expect(await response.json()).toEqual({
    viewer: {id: 12345, login: 'reader'},
    githubProfile: {name: null, bio: null, website: null, avatarUrl: null, observedAt: expect.any(Number)},
  })
})

it('allows only explicitly configured community logins, identities and local destinations', async () => {
  for (const COMMUNITY_ORIGIN of [undefined, community + '.invalid', origin]) {
    for (const path of ['/auth/viewer', '/auth/login?community=1']) {
      expect((await worker.fetch(new Request(community + path), {...env, COMMUNITY_ORIGIN})).status).toBe(403)
    }
  }
  const config = {...env, COMMUNITY_ORIGIN: community}
  for (const suffix of [
    '&following=0',
    '&bookmarks=0',
    '&bookmarks=1&profile=123',
    '&topics=2',
    '&topic=',
    '&topic=..',
    '&topic=//other.example',
    '&topic=web%2Fdev',
    '&topic=' + 'a'.repeat(31),
    '&topic=web&profile=123',
    '&topic=web&new=1&returnTo=//elsewhere.example',
    '&topic=web&new=0',
    '&topic=..&new=1',
    '&following=1&profile=123',
    '&following=1&returnTo=//other.example',
    '&profile=123&profile=456',
    '&profile=//other.example',
    '&profile=123%2Fother',
    '&profile=0',
    '&profile=-1',
    '&profile=001',
    '&profile=1e3',
    '&profile=9007199254740992',
    '&post=//other.example',
    '&reader=' + encodeURIComponent('https://elsewhere.example' + reader),
    '&reader=' + encodeURIComponent('/articles/' + postId + '/..'),
    '&reader=' + encodeURIComponent('/articles/' + postId + '/article%2Ftitle'),
    '&reader=' + encodeURIComponent('/articles/' + postId + '/bad%'),
    '&reader=' + encodeURIComponent('/articles/' + postId + '/slug?article=other'),
    '&reader=' + encodeURIComponent('/articles/not-an-id/hello'),
    '&reader=' + encodeURIComponent(reader) + '&new=1',
    '&new=1&post=' + postId,
    '&new=0',
    '&challenge=' + 'v'.repeat(43),
    '&returnTo=https://other.example/',
  ]) {
    const request = new Request(community + '/auth/login?community=1' + suffix)
    expect((await worker.fetch(request, config)).status).toBe(400)
  }
  expect(await env.DB.prepare('SELECT 1 FROM oauth_states').first()).toBeNull()
})

it('caches repository configuration but validates every article URL without fetching opt-in records', async () => {
  const res = await worker.fetch(new Request(endpoint), env)
  expect(await res.json()).toMatchObject({login: null, thread: null})
  expect((await worker.fetch(new Request(endpoint.replace('blog.example', 'other.example')), env)).status).toBe(403)
  expect((await worker.fetch(new Request(endpoint.replace(origin, 'https://blog.example')), env)).status).toBe(403)
  expect(creates).toBe(0)
  expect(github.graphql).toHaveBeenCalledTimes(2)
  expect(fetch).not.toHaveBeenCalled()
})
it('previews using only the authenticated reader', async () => {
  expect((await post({action: 'preview', body: 'hi'})).status).toBe(401)
  await login()
  github.render.mockResolvedValue({data: '<p>hi</p>'})
  expect(await (await post({action: 'preview', body: 'hi'})).json()).toEqual({html: '<p>hi</p>'})
  expect(github.graphql).not.toHaveBeenCalled()
  expect(github.render).toHaveBeenCalledWith({mode: 'gfm', context: 'octo/journal', text: 'hi'})
})
it('rejects an unapproved app destination before reserving a thread', async () => {
  await login()
  await worker.fetch(new Request(endpoint, {headers: {cookie}}), env)
  expect((await post({action: 'comment', body: 'hi'}, endpoint + '&category=custom')).status).toBe(403)
  expect(creates).toBe(0)
  expect(await env.DB.prepare('SELECT * FROM threads').first()).toBeNull()
})
it.each([
  ['missing manifest', () => new Response(null, {status: 404}), 403],
  ['disabled article', () => Response.json({...manifest(), articles: {}}), 403],
  ['different literal path', () => Response.json({...manifest(), articles: {'/journal/posts/A': {}}}), 403],
  ['custom category with General requested', () => Response.json(manifest('custom')), 403],
  ['unsupported version', () => Response.json({...manifest(), version: 2}), 403],
  ['oversized manifest', () => new Response(JSON.stringify(manifest()) + ' '.repeat(MANIFEST_MAX_BYTES)), 503],
  ['invalid JSON', () => new Response('{'), 503],
  ['redirect', () => new Response(null, {status: 302}), 503],
  ['upstream failure', () => new Response(null, {status: 500}), 503],
])('blocks first writes with %s', async (_, response, status) => {
  await login()
  await worker.fetch(new Request(endpoint, {headers: {cookie}}), env)
  for (const action of ['comment', 'reaction', 'upvote']) {
    vi.mocked(fetch).mockResolvedValueOnce(response())
    expect((await post({action, body: 'hi', add: true, content: 'HEART'})).status).toBe(status)
  }
  expect(creates).toBe(0)
  expect(await env.DB.prepare('SELECT * FROM threads').first()).toBeNull()
})

it('uses the generated default manifest once and keeps mapped threads usable after opt-out', async () => {
  await login()
  const json = serializeCommentsManifest([
    {decodedPath: '/journal/posts/%41', comments: true, title: '猫 100%', description: 'Published'},
  ])
  await worker.fetch(new Request(endpoint, {headers: {cookie}}), env)
  vi.mocked(fetch).mockResolvedValueOnce(new Response(json))
  expect((await post({action: 'comment', body: 'first'})).ok).toBe(true)
  const input = github.graphql.mock.calls.find(([q]) => q.includes('createDiscussion('))![1].input
  expect(input.body).toContain('猫 100')
  vi.mocked(fetch)
    .mockClear()
    .mockResolvedValue(new Response(null, {status: 404}))
  expect((await worker.fetch(new Request(endpoint), env)).ok).toBe(true)
  expect((await post({action: 'comment', body: 'second'})).ok).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
  expect(creates).toBe(1)
})

it('creates the topic as the app in the published category and comments as the reader', async () => {
  await login()
  const data = {
    action: 'comment',
    body: 'hello',
    metadata: {title: 'Untrusted title', description: 'Untrusted description'},
  }
  expect((await post(data, endpoint + '&category=unknown')).status).toBe(422)
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(manifest('custom')))
  expect((await post(data, endpoint + '&category=custom')).status).toBe(200)
  const input = github.graphql.mock.calls.find(([q]) => q.includes('createDiscussion('))![1].input
  expect(input).toEqual({
    categoryId: 'special',
    repositoryId: 'repo',
    title: '/journal/posts/%41',
    body: '[A \\[link\\]](<' + article + '>)\n\n\\@user \\# title',
  })
  expect(github.userGraph.mock.calls.some(([q]) => q.includes('createDiscussion('))).toBe(false)
  expect(github.userGraph.mock.calls.some(([q]) => q.includes('addDiscussionComment('))).toBe(true)
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(200)
  expect(creates).toBe(1)
})
it('binds a one-use callback, encrypts credentials, refreshes, expires and signs out', async () => {
  const started = Date.now()
  const callback = await login({...env, COMMUNITY_ORIGIN: origin})
  expect((await worker.fetch(callback, env)).status).toBe(400)
  const row = await env.DB.prepare('SELECT credentials FROM sessions').first<{credentials: string}>()
  expect(row?.credentials).not.toContain('secret-access')
  expect(row?.credentials).not.toContain('Sam Reader')
  const viewer = () =>
    worker.fetch(new Request(origin + '/auth/viewer', {headers: {cookie}}), {...env, COMMUNITY_ORIGIN: origin})
  const beforeRefresh = await (await viewer()).json()
  expect(beforeRefresh.githubProfile.observedAt).toBeGreaterThanOrEqual(started)
  expect(beforeRefresh.githubProfile.observedAt).toBeLessThanOrEqual(Date.now())
  const thread = await (await worker.fetch(new Request(endpoint, {headers: {cookie}}), env)).json()
  expect(thread).toMatchObject({login: 'reader'})
  expect(thread).not.toHaveProperty('githubProfile')
  expect(oauthCalls).toBe(2)
  expect(await (await viewer()).json()).toEqual(beforeRefresh)
  expect(github.user).toHaveBeenCalledTimes(1)
  await env.DB.prepare('UPDATE sessions SET expires=0').run()
  expect(await (await viewer()).json()).toEqual({viewer: null})
  expect((await post({action: 'comment', body: 'hi'})).status).toBe(401)
  await login()
  expect((await post({}, origin + '/auth/logout')).status).toBe(200)
  expect((await post({action: 'comment', body: 'hi'})).status).toBe(401)
})
it('serializes first writes and verifies target ownership for replies and reactions', async () => {
  await login()
  await worker.fetch(new Request(endpoint, {headers: {cookie}}), env)
  const results = await Promise.all([post({action: 'comment', body: 'one'}), post({action: 'comment', body: 'two'})])
  expect(results.some(r => r.ok)).toBe(true)
  expect(creates).toBe(1)
  expect((await post({action: 'reply', body: 'hello', target: 'foreign'})).status).toBe(403)
  expect((await post({action: 'reply', body: 'hello', target: 'thread'})).status).toBe(400)
  expect((await post({action: 'reaction', target: 'foreign', add: true, content: 'HEART'})).status).toBe(403)
  expect((await post({action: 'upvote', target: 'foreign', add: true})).status).toBe(403)
  expect((await post({action: 'reply', body: 'hello', target: 'ours'})).status).toBe(200)
  expect((await post({action: 'reaction', target: 'ours', add: true, content: 'HEART'})).status).toBe(200)
  expect((await post({action: 'reaction', target: 'thread', add: true, content: 'EYES'})).status).toBe(200)
  expect((await post({action: 'upvote', target: 'ours', add: true})).status).toBe(200)
  expect((await post({action: 'upvote', target: 'thread', add: false})).status).toBe(200)
  expect(github.userGraph.mock.calls.some(([q]) => q.includes('addDiscussionComment(input'))).toBe(true)
  expect(github.userGraph.mock.calls.some(([q]) => q.includes('addUpvote(input'))).toBe(true)
  expect(github.userGraph.mock.calls.some(([q]) => q.includes('removeUpvote(input'))).toBe(true)
})

it('enforces the published Pages base, opt-in and category before delegated creation', async () => {
  const key = 'k'.repeat(43)
  const hosted = {...env, GITHUB_APP_ID: '6299964', DEMO_DISCUSSION_KEY: key}
  const resolve = (article: string, category = 'general') =>
    worker.fetch(
      new Request('https://comments.slug.md/api/demo/discussion?' + new URLSearchParams({article, category}), {
        method: 'POST',
        headers: {Authorization: 'Bearer ' + key},
      }),
      hosted,
    )
  expect((await resolve('https://slug-md.github.io/other/posts/welcome')).status).toBe(403)
  expect(fetch).not.toHaveBeenCalled()
  vi.mocked(fetch).mockImplementation(async () =>
    Response.json({...manifest(), articles: {'/demo/posts/welcome': {title: 'Welcome', description: 'Demo'}}}),
  )
  expect((await resolve(demoBase + '/posts/unlisted')).status).toBe(403)
  expect((await resolve(demoBase + '/posts/welcome', 'custom')).status).toBe(403)
  expect(creates).toBe(0)
  expect(await hosted.DB.prepare('SELECT * FROM threads').first()).toBeNull()
})

it('shares the hosted demo creation lease and Discussion across separate local and hosted sessions', async ({
  onTestFinished,
}) => {
  const proxy = await testDatabase()
  onTestFinished(() => proxy.dispose())
  const key = 'k'.repeat(43)
  const hosted = {...env, GITHUB_APP_ID: '6299964', DEMO_DISCUSSION_KEY: key}
  const dev = {
    ...hosted,
    DB: proxy.env.DB,
    GITHUB_APP_ID: '1138292',
    SESSION_KEY: Buffer.alloc(32, 2).toString('base64'),
  }
  const site = 'https://comments.slug.md'
  const canonical = demoBase + '/posts/%2541'
  const path = '/demo/posts/%41'
  const query = new URLSearchParams({owner: 'slug-md', repo: 'demo', article: canonical})
  async function reader(config: Env, base: string, name: string) {
    github.user.mockReturnValueOnce({id: 123, login: name})
    await login(config, base, query)
    const headers = {cookie, origin: base, 'content-type': 'application/json'}
    return (data?: Record<string, unknown>) =>
      worker.fetch(
        new Request(base + '/api/thread?' + query, {
          headers,
          method: data ? 'POST' : 'GET',
          body: JSON.stringify(data),
        }),
        config,
      )
  }
  const local = await reader(dev, 'http://localhost:8787', 'local-reader')
  const published = await reader(hosted, site, 'hosted-reader')
  await dev.DB.prepare('INSERT INTO threads(repo_id,path,discussion) VALUES (?,?,?)')
    .bind(demoRepoId, path, 'stale-local-id')
    .run()

  const delegated: Request[] = []
  const oauth = fetch
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (input === 'https://github.com/login/oauth/access_token') return oauth(input, init)
    const request = new Request(input, init)
    if (request.url === demoBase + '/comments.json')
      return Response.json({...manifest(), articles: {[path]: {title: 'Demo', description: 'Shared'}}})
    delegated.push(request.clone())
    return worker.fetch(request, hosted)
  })

  expect(await (await local()).json()).toMatchObject({login: 'local-reader', thread: null})
  expect(creates).toBe(0)
  expect(await hosted.DB.prepare('SELECT * FROM threads').first()).toBeNull()

  // Interleave a hosted first vote while GitHub is still creating the thread for the local reader.
  const vote = {action: 'upvote', add: true}
  github.onCreate.mockImplementationOnce(async () => (await published(vote)).status)
  expect((await local({action: 'comment', body: 'Local comment'})).status).toBe(200)
  expect(github.onCreate).toHaveResolvedWith(503)
  expect((await published(vote)).status).toBe(200)
  expect(github.onCreate).toHaveBeenCalledExactlyOnceWith('slug-md')
  expect(github.userGraph).toHaveBeenCalledWith(expect.stringContaining('addDiscussionComment('), {
    input: {discussionId: 'thread', body: 'Local comment'},
  })
  expect(github.userGraph).toHaveBeenCalledWith(expect.stringContaining('addUpvote('), {input: {subjectId: 'thread'}})
  expect(await (await local()).json()).toMatchObject({login: 'local-reader', thread: {id: 'thread'}})
  expect(await (await published()).json()).toMatchObject({login: 'hosted-reader', thread: {id: 'thread'}})
  expect(await hosted.DB.prepare('SELECT discussion FROM threads').first('discussion')).toBe('thread')
  expect(await dev.DB.prepare('SELECT discussion FROM threads').first('discussion')).toBe('stale-local-id')
  expect(delegated.map(request => request.method)).toEqual(['GET', 'POST', 'GET'])
  for (const request of delegated) {
    expect(request.url).toBe(
      site + '/api/demo/discussion?' + new URLSearchParams({article: canonical, category: 'general'}),
    )
    expect(request.headers.get('authorization')).toBe('Bearer ' + key)
    expect(request.redirect).toBe('manual')
    expect(request.headers.has('cookie')).toBe(false)
    expect(await request.text()).toBe('')
  }
})

it('recovers an unmapped thread on first read even after a category change', async () => {
  remoteId = 'thread'
  const response = await worker.fetch(new Request(endpoint + '&category=removed'), env)
  expect(await response.json()).toMatchObject({thread: {id: 'thread'}})
  expect(await env.DB.prepare('SELECT discussion FROM threads').first('discussion')).toBe('thread')
  expect(fetch).not.toHaveBeenCalled()
  expect(creates).toBe(0)
})

it('reuses a completed negative scan for reads but checks again before creating', async () => {
  await login()
  await worker.fetch(new Request(endpoint), env)
  await worker.fetch(new Request(endpoint), env)
  expect(github.graphql.mock.calls.filter(([q]) => q.includes('discussions(first:'))).toHaveLength(1)
  remoteId = 'thread'
  expect((await post({action: 'comment', body: 'hello'})).ok).toBe(true)
  expect(creates).toBe(0)
})

it('ignores unrelated authors and recovers an app backlink on a later page after a title edit', async () => {
  const original = github.graphql.getMockImplementation()!
  github.graphql.mockImplementation(async (query: string, args) => {
    if (!query.includes('discussions(first:')) return original(query, args)
    const second = args.after === 'next'
    return {
      repository: {
        discussions: {
          nodes: [
            {
              id: second ? 'thread' : 'foreign',
              title: second ? 'Renamed' : '/journal/posts/%41',
              body: '[Title](<' + article + '>)\n\nDescription',
              author: {__typename: second ? 'Bot' : 'User', login: 'slug'},
            },
          ],
          pageInfo: {hasNextPage: !second, endCursor: second ? null : 'next'},
        },
      },
    }
  })
  expect((await worker.fetch(new Request(endpoint), env)).ok).toBe(true)
  expect(await env.DB.prepare('SELECT discussion FROM threads').first('discussion')).toBe('thread')
})

it('does not bind or create when two app discussions claim the same article', async () => {
  await login()
  const original = github.graphql.getMockImplementation()!
  github.graphql.mockImplementation(async (query: string, args) => {
    if (!query.includes('discussions(first:')) return original(query, args)
    return {
      repository: {
        discussions: {
          nodes: ['a', 'b'].map(id => ({
            id,
            title: '/journal/posts/%41',
            body: '<' + article + '>',
            author: {__typename: 'Bot', login: 'slug[bot]'},
          })),
          pageInfo: {hasNextPage: false},
        },
      },
    }
  })
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(409)
  expect((await post({action: 'comment', body: 'hi'})).status).toBe(409)
  expect(await env.DB.prepare('SELECT * FROM threads').first()).toBeNull()
  expect(creates).toBe(0)
})

it('reconciles an interrupted create using app ownership and the literal path', async () => {
  await env.DB.prepare('INSERT INTO threads(repo_id,path) VALUES (?,?)').bind(3, '/journal/posts/%41').run()
  remoteId = 'thread'
  expect((await worker.fetch(new Request(endpoint), env)).ok).toBe(true)
  expect(await env.DB.prepare('SELECT discussion FROM threads').first('discussion')).toBe(remoteId)
  expect(creates).toBe(0)
})

it('recovers a stale first-write reservation after checking GitHub', async () => {
  await login()
  await env.DB.prepare('INSERT INTO threads(repo_id,path,lease_until) VALUES (?,?,?)')
    .bind(3, '/journal/posts/%41', Date.now() - 1)
    .run()
  expect((await post({action: 'comment', body: 'retry'})).status).toBe(200)
  expect(creates).toBe(1)
})
it('passes cursors for comments and replies and reports upstream failures separately from empty threads', async () => {
  await env.DB.prepare('INSERT INTO threads(repo_id,path,discussion) VALUES (?,?,?)')
    .bind(3, '/journal/posts/%41', 'thread')
    .run()
  github.graphql.mockImplementation(async (q: string, args) => {
    if (q.includes('discussionCategories('))
      return {
        repository: {
          id: 'repo',
          databaseId: 3,
          isPrivate: false,
          hasDiscussionsEnabled: true,
          discussionCategories: {
            nodes: [
              {slug: 'general', id: 'category'},
              {slug: 'custom', id: 'special'},
            ],
          },
        },
      }
    if (q.includes('replyTo{id}')) return {node: {discussion: {id: 'thread'}}}
    if (q.includes('replies(first:20'))
      return {
        node: {
          discussion: {id: 'thread', repository: {id: 'repo'}},
          replies: {nodes: [{id: 'reply'}], pageInfo: {hasNextPage: false}},
        },
      }
    expect(args.after).toBe('cursor')
    return {
      node: {
        id: 'thread',
        repository: {id: 'repo'},
        category: {id: 'category'},
        locked: true,
        comments: {nodes: [], pageInfo: {hasNextPage: false}},
      },
    }
  })
  expect(
    await (await worker.fetch(new Request(endpoint + '&after=cursor&parent=ours&replyAfter=next'), env)).json(),
  ).toMatchObject({nodes: [{id: 'reply'}]})
  expect(github.graphql.mock.calls.some(([, args]) => args.after === 'next')).toBe(true)
  github.graphql.mockRejectedValueOnce(new Error('upstream failed'))
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(502)
})

it('creates a discussion on the first thread reaction or upvote and returns created comments', async () => {
  await login()
  github.userGraph.mockImplementation(async (q: string, args) => {
    if (q.includes('update:')) {
      return {
        update: {
          subject: {
            id: args.input.subjectId,
            reactionGroups: [{content: 'HEART', viewerHasReacted: true, reactors: {totalCount: 1}}],
            upvoteCount: 1,
            viewerHasUpvoted: true,
          },
        },
      }
    }
    if (q.includes('addDiscussionComment(')) {
      return {
        addDiscussionComment: {
          comment: {
            id: 'c-new',
            url: 'https://github.com/octo/journal/discussions/1#discussioncomment-1',
            createdAt: '2026-04-01T12:00:00Z',
            lastEditedAt: null,
            deletedAt: null,
            isMinimized: false,
            authorAssociation: 'NONE',
            viewerDidAuthor: true,
            upvoteCount: 0,
            viewerHasUpvoted: false,
            viewerCanUpvote: true,
            author: {
              login: 'reader',
              avatarUrl: 'https://avatars.githubusercontent.com/u/2?v=4',
              url: 'https://github.com/reader',
            },
            bodyHTML: '<p>new</p>',
            reactionGroups: [],
            replies: {totalCount: 0, pageInfo: {hasNextPage: false, endCursor: null}, nodes: []},
          },
        },
      }
    }
    if (q.includes('replyTo{id}')) {
      const thread = {id: 'thread', repository: {id: 'repo'}}
      return {node: args.id === 'thread' ? thread : {discussion: thread}}
    }
    return github.graphql(q, args)
  })

  const reactRes = await post({
    action: 'reaction',
    content: 'HEART',
    add: true,
    metadata: {title: 'First Post', description: 'Intro'},
  })
  expect(reactRes.status).toBe(200)
  expect(creates).toBe(1)
  expect(await reactRes.json()).toMatchObject({ok: true, subject: {id: 'thread'}})

  const commentRes = await post({action: 'comment', body: 'new'})
  expect(commentRes.status).toBe(200)
  expect(await commentRes.json()).toMatchObject({ok: true, comment: {id: 'c-new'}})
})

it('loads 16-30 comments forward without overlap, loads tailComments past 30, and forwards bounded limit/before cursors', async () => {
  await env.DB.prepare('INSERT INTO threads(repo_id,path,discussion) VALUES (?,?,?)')
    .bind(3, '/journal/posts/%41', 'thread')
    .run()

  // 1) 16-30 comments (totalCount: 22): fetches first 15, then remaining 7 via after=$endCursor (no last:15)
  const makeNodes = (start: number, count: number) => Array.from({length: count}, (_, i) => ({id: `c-${start + i}`}))

  github.graphql.mockImplementation(async (q: string, args) => {
    if (q.includes('discussionCategories('))
      return {
        repository: {
          id: 'repo',
          databaseId: 3,
          isPrivate: false,
          hasDiscussionsEnabled: true,
          discussionCategories: {nodes: [{slug: 'general', id: 'category'}]},
        },
      }
    if (q.includes('comments(last:$limit)')) {
      throw new Error('Should not fetch tail via last:$limit when totalCount <= 30')
    }
    if (args.after === 'c-15') {
      expect(args.limit).toBe(15)
      return {
        node: {
          id: 'thread',
          repository: {id: 'repo', isPrivate: false},
          comments: {
            totalCount: 22,
            nodes: makeNodes(16, 7),
            pageInfo: {hasNextPage: false, hasPreviousPage: true, startCursor: 'c-16', endCursor: 'c-22'},
          },
        },
      }
    }
    expect(args.limit).toBe(15)
    return {
      node: {
        id: 'thread',
        repository: {id: 'repo'},
        comments: {
          totalCount: 22,
          nodes: makeNodes(1, 15),
          pageInfo: {hasNextPage: true, hasPreviousPage: false, startCursor: 'c-1', endCursor: 'c-15'},
        },
      },
    }
  })

  const midThread = (await (await worker.fetch(new Request(endpoint), env)).json()) as {
    thread: {comments: {nodes: {id: string}[]; pageInfo: {hasNextPage: boolean}}; tailComments?: unknown}
  }
  expect(midThread.thread.comments.nodes).toHaveLength(22)
  expect(midThread.thread.comments.pageInfo.hasNextPage).toBe(false)
  expect(midThread.thread.tailComments).toBeUndefined()

  // 2) > 30 comments (totalCount: 45): fetches 15 oldest + 15 newest, plus bounded before/limit and replyBefore
  github.graphql.mockImplementation(async (q: string, args) => {
    if (q.includes('discussionCategories('))
      return {
        repository: {
          id: 'repo',
          databaseId: 3,
          isPrivate: false,
          hasDiscussionsEnabled: true,
          discussionCategories: {nodes: [{slug: 'general', id: 'category'}]},
        },
      }
    if (q.includes('replies(last:20,before:$before)')) {
      expect(args.before).toBe('r-start')
      return {
        node: {
          discussion: {id: 'thread', repository: {id: 'repo'}},
          replies: {
            totalCount: 6,
            nodes: [{id: 'r-old'}],
            pageInfo: {hasNextPage: true, hasPreviousPage: false, startCursor: null, endCursor: 'r-old'},
          },
        },
      }
    }
    if (q.includes('comments(last:$limit,before:$before)')) {
      return {
        node: {
          id: 'thread',
          repository: {id: 'repo'},
          comments: {
            totalCount: 45,
            nodes: [{id: `c-mid-${args.limit}`}],
            pageInfo: {hasNextPage: true, hasPreviousPage: false, startCursor: null, endCursor: 'c-mid'},
          },
        },
      }
    }
    if (q.includes('comments(last:$limit)')) {
      expect(args.limit).toBe(15)
      return {
        node: {
          id: 'thread',
          repository: {id: 'repo', isPrivate: false},
          comments: {
            totalCount: 45,
            nodes: makeNodes(31, 15),
            pageInfo: {hasNextPage: false, hasPreviousPage: true, startCursor: 'c-tail-start', endCursor: 'c-45'},
          },
        },
      }
    }
    expect(args.limit).toBe(15)
    return {
      node: {
        id: 'thread',
        repository: {id: 'repo'},
        comments: {
          totalCount: 45,
          nodes: makeNodes(1, 15),
          pageInfo: {hasNextPage: true, hasPreviousPage: false, startCursor: 'c-1', endCursor: 'c-15'},
        },
      },
    }
  })

  const initial = (await (await worker.fetch(new Request(endpoint), env)).json()) as {
    thread: {comments: {nodes: {id: string}[]}; tailComments: {nodes: {id: string}[]}}
  }
  expect(initial.thread.comments.nodes).toHaveLength(15)
  expect(initial.thread.tailComments.nodes).toHaveLength(15)

  const prevBounded = (await (
    await worker.fetch(new Request(endpoint + '&before=c-tail-start&limit=5'), env)
  ).json()) as {thread: {comments: {nodes: {id: string}[]}}}
  expect(prevBounded.thread.comments.nodes.map(n => n.id)).toEqual(['c-mid-5'])

  const prevClamped = (await (
    await worker.fetch(new Request(endpoint + '&before=c-tail-start&limit=99'), env)
  ).json()) as {thread: {comments: {nodes: {id: string}[]}}}
  expect(prevClamped.thread.comments.nodes.map(n => n.id)).toEqual(['c-mid-15'])

  const prevReplies = (await (
    await worker.fetch(new Request(endpoint + '&parent=ours&replyBefore=r-start'), env)
  ).json()) as {nodes: {id: string}[]}
  expect(prevReplies.nodes.map(n => n.id)).toEqual(['r-old'])
})

it('seeds thread setup from status and invalidates it when a fresh check disables the site', async () => {
  const status = () => worker.fetch(new Request(origin + '/api/status/octo/journal'), env)
  expect(await (await status()).json()).toEqual({enabled: true})
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(200)
  expect(github.graphql.mock.calls.filter(([query]) => query.includes('discussionCategories('))).toHaveLength(1)
  github.graphql.mockResolvedValueOnce({repository: {databaseId: 3, isPrivate: true}})
  expect(await (await status()).json()).toEqual({enabled: false})
  github.graphql.mockResolvedValueOnce({repository: {databaseId: 3, isPrivate: true}})
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(422)
})

it('uses a previous window size without caching comments, including when a discussion grows or shrinks', async () => {
  await worker.fetch(new Request(origin + '/api/status/octo/journal'), env)
  await env.DB.prepare('INSERT INTO threads(repo_id,path,discussion) VALUES (?,?,?)')
    .bind(3, '/journal/posts/%41', 'thread')
    .run()
  let count = 20
  let version = 0
  const page = (start: number, size: number) => {
    const end = Math.min(start + size, count)
    return {
      nodes: Array.from({length: end - start}, (_, i) => ({id: start + i + 1, bodyHTML: String(version)})),
      totalCount: count,
      pageInfo: {
        hasNextPage: end < count,
        hasPreviousPage: start > 0,
        startCursor: 'c' + (start + 1),
        endCursor: 'c' + end,
      },
    }
  }
  github.graphql.mockImplementation(async (query: string, {limit, tailLimit, after}) => {
    expect(Boolean(tailLimit)).toBe(query.includes('tailComments:comments(last:$tailLimit)'))
    const last = query.includes('comments(last:$limit)')
    const start = last ? count - limit : after ? Number(after.slice(1)) : 0
    return {
      node: {
        id: 'thread',
        repository: {id: 'repo', isPrivate: false},
        comments: page(start, limit),
        ...(tailLimit ? {tailComments: page(Math.max(0, count - tailLimit), tailLimit)} : {}),
      },
    }
  })
  async function read(total: number, calls: number, tail?: number) {
    count = total
    version++
    github.graphql.mockClear()
    const response = await worker.fetch(new Request(endpoint), env)
    const {thread} = (await response.json()) as {
      thread: {comments: ReturnType<typeof page>; tailComments?: ReturnType<typeof page>}
    }
    expect(github.graphql).toHaveBeenCalledTimes(calls)
    expect(github.graphql.mock.calls[0]![1].tailLimit).toBe(tail)
    expect(thread.comments).toEqual(page(0, total > 30 ? 15 : total))
    expect(thread.tailComments).toEqual(total > 30 ? page(total - 15, 15) : undefined)
  }
  await read(20, 2)
  await read(20, 1, 5)
  await read(16, 1, 5)
  await read(30, 2, 1)
  await read(31, 1, 15)
  await read(45, 1, 15)
  await read(15, 1, 15)
  await read(1, 1)

  // Do not expose a page if a discussion moved between requests.
  count = 45
  github.graphql
    .mockResolvedValueOnce({node: {id: 'thread', repository: {id: 'repo'}, comments: page(0, 15)}})
    .mockResolvedValueOnce({node: {id: 'thread', repository: {id: 'elsewhere'}, comments: page(30, 15)}})
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(409)
})

it('keeps viewer state separate from a pending anonymous read and forgets failed reads', async () => {
  await login()
  remoteId = 'thread'
  await worker.fetch(new Request(endpoint, {headers: {cookie}}), env)
  const ctx = {waitUntil: vi.fn()}
  const get = (signedIn = false) => worker.fetch(new Request(endpoint, {headers: signedIn ? {cookie} : {}}), env, ctx)
  const waiting = Promise.withResolvers<never>()
  github.graphql.mockClear()
  github.graphql.mockReturnValueOnce(waiting.promise)
  const first = get()
  await vi.waitFor(() => expect(github.graphql).toHaveBeenCalledTimes(1))
  github.userGraph.mockResolvedValueOnce({
    node: {
      id: 'thread',
      repository: {id: 'repo', isPrivate: false},
      viewerHasUpvoted: true,
      comments: {nodes: [], pageInfo: {hasNextPage: false}},
    },
  })
  expect(await (await get(true)).json()).toMatchObject({login: 'reader', thread: {viewerHasUpvoted: true}})
  waiting.reject(new Error('unavailable'))
  expect((await first).status).toBe(502)
  expect(await (await get()).json()).toMatchObject({login: null, thread: {id: 'thread'}})
  expect(github.graphql).toHaveBeenCalledTimes(2)
})

it('resolves both cookies in one read and falls back to the embed only when the first-party session is stale', async () => {
  await login()
  const embedded = 'b'.repeat(43)
  await env.DB.prepare('INSERT INTO embed_sessions(id,session_id) SELECT ?,id FROM sessions')
    .bind(createHash('sha256').update(embedded).digest('base64url'))
    .run()
  await env.DB.prepare("UPDATE sessions SET login='embedded'").run()
  await login()
  const both = cookie + '; __Host-slug-embed=' + embedded
  const read = async () => (await worker.fetch(new Request(endpoint, {headers: {cookie: both}}), env)).json()
  expect(await read()).toMatchObject({login: 'reader', thread: null})
  await env.DB.prepare("UPDATE sessions SET expires=0 WHERE login='reader'").run()
  expect(await read()).toMatchObject({login: 'embedded', thread: null})
  cookie = both
  expect((await post({}, origin + '/auth/logout')).status).toBe(200)
  expect(await read()).toMatchObject({login: null, thread: null})
})

afterEach(() => {
  const queries = new Set([...github.graphql.mock.calls, ...github.userGraph.mock.calls].map(([query]) => query))
  for (const query of queries) expect(validate(query).map(error => error.message)).toEqual([])
})

it('checks the session key before redirecting the browser to GitHub', async () => {
  const response = await worker.fetch(new Request(origin + '/auth/login?' + params), {...env, SESSION_KEY: 'invalid'})
  expect(response.status).toBe(503)
  expect(await response.text()).toContain('SESSION_KEY')
  expect(oauthCalls).toBe(0)
})

it.each([
  ['http://localhost:8787', 'http://localhost:5173/', 'http://localhost:5173'],
  ['http://localhost:8787', 'http://localhost:51730/', 'https://blog.example'],
  ['http://localhost:8787', 'https://blog.example/', 'https://blog.example'],
  [origin, 'http://localhost:5173/', 'https://blog.example'],
])('restricts iframe parents for %s with referrer %s', async (host, referrer, expected) => {
  const request = new Request(host + '/thread/?' + params + '&embed=1', {headers: {Referer: referrer}})
  const response = await worker.fetch(request, {
    ...env,
    ASSETS: {fetch: async () => new Response('', {headers: {'Content-Type': 'text/html'}})},
  })
  expect(response.headers.get('Content-Security-Policy')?.split('frame-ancestors ')[1]).toBe(expected)
})

it.each(['http://localhost:8787', 'http://127.0.0.1:8787'])(
  'uses unprefixed non-Secure Lax cookies on loopback HTTP (%s)',
  async localOrigin => {
    const start = await worker.fetch(new Request(localOrigin + '/auth/login?' + params), env)
    expect(start.status).toBe(302)
    const startCookie = start.headers.get('set-cookie') ?? ''
    expect(startCookie).toMatch(/^slug-oauth=[^;]+; Path=\/; HttpOnly; Max-Age=600; SameSite=Lax$/)

    const state = new URL(start.headers.get('location')!).searchParams.get('state')
    const cb = await worker.fetch(
      new Request(localOrigin + '/auth/callback?code=ok&state=' + state, {
        headers: {cookie: startCookie.split(';')[0]!},
      }),
      env,
    )
    expect(cb.status).toBe(303)
    const setCookies = cb.headers.getSetCookie()
    expect(setCookies).toContain('slug-oauth=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax')
    const sessionHeader = setCookies.find(c => c.startsWith('slug='))
    expect(sessionHeader).toMatch(/^slug=[^;]+; Path=\/; HttpOnly; Max-Age=2592000; SameSite=Lax$/)

    const sessionCookie = sessionHeader!.split(';')[0]!
    const authed = await worker.fetch(
      new Request(localOrigin + '/api/thread?' + params, {headers: {cookie: sessionCookie}}),
      env,
    )
    expect(await authed.json()).toMatchObject({login: 'reader'})

    const loggedOut = await worker.fetch(
      new Request(localOrigin + '/auth/logout', {
        method: 'POST',
        headers: {origin: localOrigin, cookie: sessionCookie},
      }),
      env,
    )
    expect(loggedOut.status).toBe(200)
    expect(loggedOut.headers.get('set-cookie')).toBe('slug=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax')

    const afterLogout = await worker.fetch(
      new Request(localOrigin + '/api/thread?' + params, {headers: {cookie: sessionCookie}}),
      env,
    )
    expect(await afterLogout.json()).toMatchObject({login: null})
  },
)

it.each(['https://comments.example', 'https://localhost:8787', 'http://comments.example'])(
  'requires __Host- Secure SameSite=None session cookies on %s and ignores unprefixed cookies',
  async hostOrigin => {
    const start = await worker.fetch(new Request(hostOrigin + '/auth/login?' + params), env)
    expect(start.status).toBe(302)
    const startCookie = start.headers.get('set-cookie') ?? ''
    expect(startCookie).toMatch(/^__Host-slug-oauth=[^;]+; Path=\/; Secure; HttpOnly; Max-Age=600; SameSite=Lax$/)

    const state = new URL(start.headers.get('location')!).searchParams.get('state')
    const stateValue = startCookie.split(';')[0]!.split('=')[1]
    const unprefixedCb = await worker.fetch(
      new Request(hostOrigin + '/auth/callback?code=ok&state=' + state, {
        headers: {cookie: 'slug-oauth=' + stateValue},
      }),
      env,
    )
    expect(unprefixedCb.status).toBe(400)

    const cb = await worker.fetch(
      new Request(hostOrigin + '/auth/callback?code=ok&state=' + state, {
        headers: {cookie: startCookie.split(';')[0]!},
      }),
      env,
    )
    expect(cb.status).toBe(303)
    const setCookies = cb.headers.getSetCookie()
    expect(setCookies).toContain('__Host-slug-oauth=; Path=/; Secure; HttpOnly; Max-Age=0; SameSite=Lax')
    const sessionHeader = setCookies.find(c => c.startsWith('__Host-slug='))
    expect(sessionHeader).toMatch(/^__Host-slug=[^;]+; Path=\/; Secure; HttpOnly; Max-Age=2592000; SameSite=None$/)

    const sessionValue = sessionHeader!.split(';')[0]!.split('=')[1]
    const unprefixedThread = await worker.fetch(
      new Request(hostOrigin + '/api/thread?' + params, {
        headers: {cookie: 'slug=' + sessionValue},
      }),
      env,
    )
    expect(await unprefixedThread.json()).toMatchObject({login: null})
  },
)

it('passes WorkerOctokit to App', async () => {
  github.appOptions.length = 0
  await worker.fetch(new Request(endpoint), env)
  expect(github.appOptions).toContainEqual(expect.objectContaining({Octokit: WorkerOctokit}))
})

it('binds embedded login to the initiating verifier, reuses first-party login and revokes both on logout', async () => {
  const verifier = 'v'.repeat(43)
  const challenge = (await import('node:crypto')).createHash('sha256').update(verifier).digest('base64url')
  const url = origin + '/auth/login?' + params + '&challenge=' + challenge
  const start = await worker.fetch(new Request(url), env)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')
  const done = await worker.fetch(
    new Request(origin + '/auth/callback?code=ok&state=' + state, {
      headers: {cookie: start.headers.get('set-cookie')!.split(';')[0]!},
    }),
    env,
  )
  expect(done.status).toBe(200)
  const first = done.headers
    .getSetCookie()
    .find(c => c.startsWith('__Host-slug='))!
    .split(';')[0]!
  const html = await done.text()
  const code = html.match(/dataset.exchange = '([\w-]+)'/)![1]!
  expect(html).not.toContain(first.split('=')[1])
  const exchange = origin + '/auth/exchange'
  expect((await post({code, verifier: 'x'.repeat(43)}, exchange)).status).toBe(401)
  const issued = await post({code, verifier}, exchange)
  expect(issued.status).toBe(200)
  expect((await post({code, verifier}, exchange)).status).toBe(401)
  const header = issued.headers.get('set-cookie')!
  expect(header).toMatch(/^__Host-slug-embed=.*Secure; HttpOnly;.*SameSite=None; Partitioned/)
  cookie = header.split(';')[0]!
  const communityIdentity = await worker.fetch(new Request(origin + '/auth/viewer', {headers: {cookie}}), {
    ...env,
    COMMUNITY_ORIGIN: origin,
  })
  expect(await communityIdentity.json()).toEqual({viewer: null})
  const viewer = async (value: string) =>
    (await worker.fetch(new Request(endpoint, {headers: {cookie: value}}), env)).json()
  expect(await viewer(cookie)).toMatchObject({login: 'reader'})
  const callsAfterRefresh = oauthCalls
  const reused = await worker.fetch(new Request(url, {headers: {cookie: first}}), env)
  expect(reused.status).toBe(200)
  expect(await reused.text()).toContain('auth-ready')
  expect(oauthCalls).toBe(callsAfterRefresh)
  expect((await post({}, origin + '/auth/logout')).status).toBe(200)
  expect(await viewer(first)).toMatchObject({login: null})
  expect(await viewer(cookie)).toMatchObject({login: null})
})

it.each([
  [{status: 403, response: {headers: {'retry-after': '13'}}}, 429, '13'],
  [{status: 429}, 429, '60'],
  [{status: 403, message: 'You have exceeded a secondary rate limit.'}, 429, '60'],
  [{errors: [{type: 'RATE_LIMITED'}], headers: {'retry-after': '45'}}, 429, '45'],
  [{status: 503, response: {headers: {'retry-after': '30'}}}, 503, '30'],
] as const)('preserves repository settings when GitHub requests backoff %j', async (error, status, delay) => {
  remoteId = 'thread'
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(200)
  github.graphql.mockRejectedValueOnce(error)
  const response = await worker.fetch(new Request(endpoint), env)
  expect(response.status).toBe(status)
  expect(response.headers.get('Retry-After')).toBe(delay)
  expect((await worker.fetch(new Request(endpoint), env)).status).toBe(200)
  expect(github.graphql.mock.calls.filter(([q]) => q.includes('discussionCategories('))).toHaveLength(1)
})
it('honors the primary limit reset without conflating permission errors', async () => {
  const reset = Math.floor(Date.now() / 1000) + 120
  github.graphql.mockRejectedValueOnce({
    status: 403,
    response: {headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset)}},
  })
  const limited = await worker.fetch(new Request(endpoint), env)
  expect(limited.status).toBe(429)
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(119)
  github.graphql.mockRejectedValueOnce({status: 403})
  const denied = await worker.fetch(new Request(endpoint), env)
  expect(denied.status).toBe(502)
  expect(denied.headers.has('Retry-After')).toBe(false)
})

it('reports public readiness without creating a discussion or revealing private settings', async () => {
  const read = (suffix = '') => worker.fetch(new Request(origin + '/api/status/octo/blog' + suffix), env)
  expect(await (await read()).json()).toEqual({enabled: true})
  expect(await (await read('?category=absent')).json()).toEqual({enabled: false, reason: 'category'})
  expect((await read('?category=bad%20category')).status).toBe(400)
  for (const flags of [{isPrivate: true}, {hasDiscussionsEnabled: false}]) {
    github.graphql.mockResolvedValueOnce({repository: {databaseId: 1, hasDiscussionsEnabled: true, ...flags}})
    expect(await (await read()).json()).toEqual({enabled: false})
  }
  github.graphql.mockRejectedValueOnce({status: 404})
  expect(await (await read()).json()).toEqual({enabled: false})
  expect(creates).toBe(0)
})
