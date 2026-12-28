// Only loaded by the local Wrangler configuration. The production bundle has
// no fixture account, session bypass or dependency on this file.
import {handle, type Env} from './index'
import {COMMUNITY_MANIFEST, serializeCommunityManifest} from '@slug/contract'

const repositories = ['journal', 'maps', 'notes']

// Deterministic Pages sites let the demo exercise the same import path as production.
function repository(repo: string) {
  return {
    repo,
    repoId: 900 + repositories.indexOf(repo),
    owner: 'river',
    ownerId: 99,
    baseUrl: 'https://river.example/' + repo,
  }
}

const pages = {
  async fetch(request: Request) {
    const repo = repositories.find(name => request.url === repository(name).baseUrl + '/' + COMMUNITY_MANIFEST)
    if (!repo) return new Response(null, {status: 404})
    const {baseUrl, owner} = repository(repo)
    const canonicalUrl = baseUrl + '/posts/100%25'
    const manifest = serializeCommunityManifest({
      version: 1,
      owner,
      repo,
      baseUrl,
      commentsOrigin: 'https://comments.example',
      category: 'general',
      articles: [
        {
          canonicalUrl,
          title: 'Mapping river bends in ' + repo,
          description: 'A field guide to the changing course of a river.',
          publishedAt: '2024-01-15T08:00:00.000Z',
          topic: 'maps',
          discussionUrl: canonicalUrl,
        },
        {
          canonicalUrl: baseUrl + '/posts/bridges',
          title: 'Old bridges in ' + repo,
          description: 'Notes from a long walk upstream.',
          publishedAt: '2024-01-10T08:00:00.000Z',
        },
      ],
    })
    return new Response(manifest, {headers: {'Content-Type': 'application/json'}})
  },
}

const fixture = {
  async fetch(request: Request) {
    const url = new URL(request.url)
    if (url.pathname === '/auth/pages') {
      const repo = url.searchParams.get('repo') ?? ''
      return url.searchParams.get('owner') === 'river' && repositories.includes(repo)
        ? Response.json(repository(repo))
        : new Response(null, {status: 422})
    }
    if (url.pathname === '/auth/viewer') {
      const signedIn = /(?:^|; *)slug-demo=river(?:;|$)/.test(request.headers.get('Cookie') ?? '')
      return Response.json(
        signedIn
          ? {
              viewer: {id: 99, login: 'river'},
              githubProfile: {
                name: 'River Chen',
                bio: 'Mapping waterways and writing about the web.',
                website: 'https://river.example/',
                avatarUrl: null,
                observedAt: 1000,
              },
            }
          : {viewer: null},
      )
    }
    if (url.pathname === '/auth/login' && request.method === 'GET') {
      const destination = new URL('/', url)
      for (const key of ['post', 'new']) {
        const value = url.searchParams.get(key)
        if (value) destination.searchParams.set(key, value)
      }
      return new Response(null, {
        status: 303,
        headers: {Location: destination.href, 'Set-Cookie': 'slug-demo=river; HttpOnly; SameSite=Lax; Path=/'},
      })
    }
    if (url.pathname === '/auth/logout' && request.method === 'POST' && request.headers.get('Origin') === url.origin)
      return Response.json(
        {ok: true},
        {headers: {'Set-Cookie': 'slug-demo=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/'}},
      )
    return new Response('Not found', {status: 404})
  },
}

export default {
  fetch(request: Request, env: Pick<Env, 'ASSETS' | 'DB'>) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname))
      return new Response('Local development only', {status: 403})
    return handle(
      request,
      {DB: env.DB, ASSETS: env.ASSETS, COMMENTS: fixture, PAGES: pages, MODERATOR_IDS: '99'},
      'slug-demo',
    )
  },
}
