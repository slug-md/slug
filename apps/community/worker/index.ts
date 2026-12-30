import type {D1Database, MessageBatch, Queue, R2Bucket} from '@cloudflare/workers-types'
import {HttpError, type GitHubProfile, type Viewer} from '../src/model'
import vinext from 'vinext/server/pages-router-entry'
import {forum} from './forum'
import {followingList, setFollowing} from './follows'
import {setTopicFollowing, topicInfo, topics} from './topics'
import {articleImage} from './article-image'
import {rendering} from './render'
import {bookmarkDetails, changeBookmarks, getLibrary} from './bookmarks'
import {githubAvatarUrl, saveProfile, syncGithubProfile} from './profiles'
import {syndication} from './syndication'
import {consumeImports, listBlogs, manageBlogs, refreshDue, type ImportJob} from './blogs'
import {notifyDeployment} from './deployments'

type Service = {fetch(request: Request): Promise<Response>}
export interface Env {
  DB: D1Database
  ASSETS: Service
  ARTICLES?: R2Bucket
  IMPORTS?: Pick<Queue<ImportJob>, 'send'>
  /** Compare single-object writes in staging or pause new packs during rollout. */
  SINGLE_ARTICLE_OBJECTS?: boolean
  COMMENTS_ORIGIN?: string
  DEPLOYMENT_ORIGIN?: string
  COMMENTS: Service
  /** Local fixtures supply published Pages responses without using the network. */
  PAGES?: Service
  MODERATOR_IDS?: string
}

// Only ask about a first-party login. Other cookies, including partitioned
// embed sessions, must not make public browsing depend on the login service.
async function identity(request: Request, env: Env, name: string) {
  const cookie = request.headers
    .get('cookie')
    ?.split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(name + '='))
  if (!cookie) return null
  const response = await env.COMMENTS.fetch(
    new Request(new URL('/auth/viewer', request.url), {headers: {cookie}, redirect: 'manual'}),
  )
  if (!response.ok) throw new HttpError(503, 'Sign-in is unavailable. Please try again later.')
  const {viewer, githubProfile} = (await response.json()) as {viewer: Viewer | null; githubProfile?: GitHubProfile}
  if (
    viewer !== null &&
    (!Number.isSafeInteger(viewer?.id) || viewer.id <= 0 || typeof viewer.login !== 'string' || !viewer.login.trim())
  )
    throw new HttpError(503, 'Could not verify your account.')
  if (!viewer) return null
  const avatarUrl = githubAvatarUrl(githubProfile?.avatarUrl)
  return {viewer: {id: viewer.id, login: viewer.login, ...(avatarUrl && {avatarUrl})}, githubProfile}
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new HttpError(415, 'Expected JSON.')
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, 'Missing request body.')
  let size = 0
  const decoder = new TextDecoder()
  let text = ''
  while (true) {
    const {value, done} = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 200_000) {
      await reader.cancel()
      throw new HttpError(413, 'The request is too large.')
    }
    text += decoder.decode(value, {stream: true})
  }
  try {
    const data = JSON.parse(text + decoder.decode())
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    // Return the same error for malformed JSON and invalid request shapes.
  }
  throw new HttpError(400, 'Expected a JSON object.')
}

function json(payload: unknown, status = 200) {
  return Response.json(payload, {
    status,
    headers: {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'},
  })
}

export async function handle(request: Request, env: Env, demoCookie?: string): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  try {
    // Use one public origin for the forum and the existing hosted comments UI.
    // Preserve the original URL, cookies, OAuth redirects and iframe policy.
    if (
      ['/auth/login', '/auth/logout', '/auth/exchange', '/auth/callback', '/api/thread', '/thread'].includes(path) ||
      ['/api/status/', '/thread/', '/assets/'].some(prefix => path.startsWith(prefix))
    )
      return await env.COMMENTS.fetch(new Request(request, {redirect: 'manual'}))

    if (path.startsWith('/auth/')) return new Response(null, {status: 404})

    // GitHub Actions has its own credentials. All browser writes below
    // still require a same-origin request and a first-party session.
    if (path === '/api/deployments') {
      await notifyDeployment(request, env)
      return json({accepted: true}, 202)
    }

    const api = path.startsWith('/api/')
    const write = api && request.method === 'POST'
    const head = request.method === 'HEAD'
    if (request.method !== 'GET' && !(api ? write : head)) throw new HttpError(405, 'Unsupported method.')
    if (write && request.headers.get('Origin') !== url.origin) throw new HttpError(403, 'Invalid request origin.')

    if (path.startsWith('/article-media/')) return await articleImage(env, path, head)
    if (path.startsWith('/community-assets/')) {
      return await env.ASSETS.fetch(request)
    }
    if (path === '/feed.xml' || path === '/sitemap.xml') {
      const xml = await syndication(env.DB, url)
      return head ? new Response(null, xml) : xml
    }
    if (path === '/robots.txt')
      return new Response(head ? null : 'User-agent: *\nAllow: /\nSitemap: ' + url.origin + '/sitemap.xml\n')

    const account = await identity(
      request,
      env,
      demoCookie ?? (url.protocol === 'https:' ? '__Host-slug' : 'slug'),
    ).catch(error => {
      // An unavailable login provider should not hide a public article.
      if (path.startsWith('/articles/')) return null
      throw error
    })
    const viewer = account?.viewer ?? null
    const github = account?.githubProfile
    if (write && !viewer) throw new HttpError(401, 'Sign in to participate.')
    const moderators = (env.MODERATOR_IDS ?? '')
      .split(',')
      .map(Number)
      .filter(id => Number.isSafeInteger(id) && id > 0)
    const session = {viewer, moderator: !!viewer && moderators.includes(viewer.id), demo: !!demoCookie}

    if (api) {
      if (!write && path === '/api/viewer') return json(session)
      const data = write ? await readBody(request) : null
      if (path === '/api/bookmarks' || (!write && path === '/api/bookmarks/item')) {
        if (!viewer) throw new HttpError(401, 'Sign in to view your bookmarks.')
        if (data) return json(await changeBookmarks(env.DB, viewer, data))
        if (path === '/api/bookmarks/item')
          return json(
            await bookmarkDetails(env.DB, viewer, url.searchParams.get('kind') ?? '', url.searchParams.get('id') ?? ''),
          )
        return json(await getLibrary(env.DB, url.searchParams, viewer))
      }
      if (!write && path === '/api/topics') return json(await topics(env.DB, url.searchParams, viewer))
      if (!write && path.startsWith('/api/topics/'))
        return json(await topicInfo(env.DB, path.slice('/api/topics/'.length), viewer))
      if (path === '/api/following/topics') {
        if (!viewer) throw new HttpError(401, 'Sign in to manage the topics you follow.')
        if (data) return json(await setTopicFollowing(env.DB, viewer, data))
        url.searchParams.set('scope', 'following')
        return json(await topics(env.DB, url.searchParams, viewer))
      }
      if (path === '/api/following') {
        if (!viewer) throw new HttpError(401, 'Sign in to manage the authors you follow.')
        return json(
          data
            ? await setFollowing(env.DB, viewer, data)
            : await followingList(env.DB, viewer, url.searchParams.get('cursor')),
        )
      }
      if (path === '/api/blogs') {
        if (!viewer) throw new HttpError(401, 'Sign in to manage your blogs.')
        const message = data ? await manageBlogs(env, url.origin, viewer, data) : undefined
        if (github && data?.action === 'connect') await cacheProfile(env.DB, viewer, github)
        return json({blogs: await listBlogs(env.DB, viewer), message})
      }
      const result =
        path === '/api/profile' && data && viewer
          ? await saveProfile(env.DB, viewer, data, github)
          : await forum(env.DB, url, viewer, data, moderators)
      // Update defaults only after a successful contribution or profile change.
      // A failed cache write must not invite a duplicate submission.
      if (
        data &&
        viewer &&
        github &&
        (path === '/api/profile' || path === '/api/posts' || data.action === 'comment' || data.action === 'edit')
      ) {
        await cacheProfile(env.DB, viewer, github)
      }
      return json(write ? result : {...result, ...session})
    }

    // Vinext extracts the nonce from the request policy for hydration scripts.
    const nonce = btoa(crypto.randomUUID())
    const policy = `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
    const page = new Request(url, {headers: {'Content-Security-Policy': policy}})
    const html = await rendering.run(
      {db: env.DB, articles: env.ARTICLES, commentsOrigin: env.COMMENTS_ORIGIN, url, session, github},
      () => vinext.fetch(page, {ASSETS: env.ASSETS}),
    )
    const response = new Response(head ? null : html.body, html)
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.headers.set('X-Content-Type-Options', 'nosniff')
    response.headers.set('Content-Security-Policy', policy)
    return response
  } catch (error) {
    if (error instanceof HttpError) return json({error: error.message}, error.status)
    console.error('Community request failed', error instanceof Error ? error.name : 'unknown')
    return json({error: 'Community is unavailable. Please try again.'}, 503)
  }
}

async function cacheProfile(db: D1Database, viewer: Viewer, github: GitHubProfile) {
  try {
    await syncGithubProfile(db, viewer, github)
  } catch (error) {
    console.error('Could not cache GitHub profile', error instanceof Error ? error.name : 'unknown')
  }
}

export default {
  async queue(batch: MessageBatch<unknown>, env: Env) {
    await consumeImports(batch.messages, env)
  },
  async scheduled(_event: unknown, env: Env) {
    await refreshDue(env)
  },
  fetch(request: Request, env: Env) {
    return handle(request, env)
  },
}
