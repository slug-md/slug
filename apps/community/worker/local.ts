// Only loaded by the local Wrangler configuration. The production bundle has
// no fixture account, session bypass or dependency on this file.
import {Buffer} from 'node:buffer'
import {handle, type Env} from './index'
import {demoThread} from './local-thread'
import {digestHex} from './publication'
import {
  COMMUNITY_MANIFEST,
  serializeCommunityManifest,
  serializeCommunityBody,
  communityArticlePath,
  communityTopics,
} from '@slug/contract'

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
    const repo = repositories.find(name => request.url.startsWith(repository(name).baseUrl + '/'))
    if (!repo) return new Response(null, {status: 404})
    const {baseUrl, owner} = repository(repo)
    const canonicalUrl = baseUrl + '/posts/100%25'
    const bridgeUrl = baseUrl + '/posts/bridges'
    const title = 'Mapping river bends in ' + repo
    const bridgeTitle = 'Old bridges in ' + repo
    const tags = ['maps', 'field notes', 'rivers']
    const main = serializeCommunityBody({
      version: 1,
      canonicalUrl,
      lang: 'en',
      readingTime: 2,
      tags,
      modifiedAt: '2024-01-16T08:00:00.000Z',
      toc: [
        {id: 'bank', text: 'Start on the outside bank', depth: 2},
        {id: 'measure', text: 'Measuring the change', depth: 2},
      ],
      html: `<h1>${title}</h1>
        <p>From the footbridge, the river looks much as it did last winter. Down at the water’s edge, a willow that used to stand a good two steps from the bank has its roots in the current.</p>
        <h2 id="bank">Start on the outside bank</h2>
        <p>Walk upstream until the channel curves away from the path. On the outside bend, look for fresh cuts in the clay. Across the water, pale gravel collects in a shallow crescent.</p>
        <blockquote><p>Photograph the same bend twice, once before the winter floods and once after the water recedes.</p></blockquote>
        <h2 id="measure">Measuring the change</h2>
        <p>I use the stone pier as a fixed point. At the same water level each spring, I measure the distance to the nearest cut in the bank.</p>
        <table><thead><tr><th>Spring</th><th>Distance from the pier</th></tr></thead><tbody><tr><td>2022</td><td>12.4 m</td></tr><tr><td>2023</td><td>11.8 m</td></tr></tbody></table>
        <p>For more landmarks along this stretch of water, see my <a href="./bridges">notes on old bridges</a>.</p>`,
    })
    const bridges = serializeCommunityBody({
      version: 1,
      canonicalUrl: bridgeUrl,
      lang: 'en',
      readingTime: 1,
      tags: [],
      toc: [],
      modifiedAt: '2024-01-10T08:00:00.000Z',
      html: `<h1>${bridgeTitle}</h1><p>The first bridge on this walk is a low stone arch. Stand under it in summer and you can still see the high-water marks from the last flood.</p>`,
    })
    const [bodyHash, bridgeHash] = await Promise.all([main, bridges].map(value => digestHex(Buffer.from(value))))
    if (request.url === baseUrl + '/' + communityArticlePath(bodyHash)) return new Response(main)
    if (request.url === baseUrl + '/' + communityArticlePath(bridgeHash)) return new Response(bridges)
    if (request.url !== baseUrl + '/' + COMMUNITY_MANIFEST) return new Response(null, {status: 404})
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
          title,
          bodyHash,
          description: 'A field guide to the changing course of a river.',
          publishedAt: '2024-01-15T08:00:00.000Z',
          topics: communityTopics(tags),
          discussionUrl: canonicalUrl,
        },
        {
          canonicalUrl: bridgeUrl,
          bodyHash: bridgeHash,
          title: bridgeTitle,
          description: 'Notes from a long walk upstream.',
          topics: [],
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
    const signedIn = /(?:^|; *)slug-demo=river(?:;|$)/.test(request.headers.get('Cookie') ?? '')
    if (url.pathname === '/api/thread') return demoThread(request, signedIn)
    if (url.pathname === '/auth/viewer') {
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
      const reader = url.searchParams.get('reader')
      const profile = url.searchParams.get('profile')
      const topic = url.searchParams.get('topic')
      if (url.searchParams.get('following') === '1') destination.pathname = '/following'
      else if (url.searchParams.get('bookmarks') === '1') destination.pathname = '/bookmarks'
      else if (url.searchParams.get('topics') === '1') destination.pathname = '/topics'
      else if (topic && /^[a-z0-9-]{1,30}$/.test(topic)) {
        if (url.searchParams.get('new') === '1') {
          destination.pathname = '/new'
          destination.searchParams.set('topic', topic)
        } else destination.pathname = '/topics/' + topic
      } else if (profile && /^[1-9]\d*$/.test(profile) && Number.isSafeInteger(Number(profile)))
        destination.pathname = '/users/' + profile
      else if (reader?.startsWith('/articles/')) {
        destination.pathname = reader
        destination.hash = 'comments'
      }
      for (const key of destination.pathname === '/' ? ['post', 'new'] : []) {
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
  fetch(request: Request, env: Pick<Env, 'ASSETS' | 'DB' | 'ARTICLES'>) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname))
      return new Response('Local development only', {status: 403})
    return handle(
      request,
      {
        DB: env.DB,
        ARTICLES: env.ARTICLES,
        COMMENTS_ORIGIN: 'https://comments.example',
        ASSETS: env.ASSETS,
        COMMENTS: fixture,
        PAGES: pages,
        MODERATOR_IDS: '99',
      },
      'slug-demo',
    )
  },
}
