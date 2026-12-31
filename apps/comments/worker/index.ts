import {embedOrigin} from '../src/embedOrigin'
import {delegatesDemo, demoDiscussion, demoPath, hostedDemoId} from './demo'
import {
  authorize,
  callback,
  communityViewer,
  exchangeEmbed,
  getViewer,
  logout,
  requireCommunityOrigin,
  threadState,
} from './session'
import {githubBackoff} from './octokit'
import {
  commentsStatus,
  communityPages,
  resetAppCache,
  discussionId,
  verifyArticle,
  readThread,
  replies,
  mutate,
  type Lifetime,
} from './github'
import {HttpError, requireSameOrigin, threadParams, type Env} from './runtime'

async function api(request: Request, env: Env, url: URL, ctx?: Lifetime) {
  let data: Record<string, unknown> = {}
  const write = request.method === 'POST'
  if (write) {
    requireSameOrigin(request)
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Expected JSON.')
    try {
      data = await request.json()
    } catch {
      throw new HttpError(400, 'Invalid JSON.')
    }
    if (!data || !['comment', 'reply', 'reaction', 'upvote', 'preview'].includes(String(data.action)))
      throw new HttpError(400, 'Unknown action.')
    if (
      !['reaction', 'upvote'].includes(String(data.action)) &&
      (typeof data.body !== 'string' || !data.body.trim() || data.body.length > 65536)
    )
      throw new HttpError(400, 'Enter a comment of up to 65536 characters.')
  } else if (request.method !== 'GET') throw new HttpError(405, 'Unsupported method.')
  const author = write ? await getViewer(request, env) : null
  if (write && !author) throw new HttpError(401, 'Sign in with GitHub to participate.')
  if (author && data.action === 'preview') {
    const {owner, repo} = threadParams(url)
    const result = await author.client.request('POST /markdown', {
      text: String(data.body),
      mode: 'gfm',
      context: owner + '/' + repo,
    })
    return Response.json({html: result.data})
  }
  const article = await verifyArticle(url, env, ctx)
  const create =
    write &&
    (data.action === 'comment' ||
      ((data.action === 'reaction' || data.action === 'upvote') &&
        (data.target === undefined || data.target === null) &&
        data.add === true))
  const delegated = delegatesDemo(url, article)
  const {mapping, viewer} = delegated
    ? {mapping: null, viewer: write ? null : await getViewer(request, env)}
    : await threadState(env, article.repoId, article.identity.decodedPath, write ? undefined : request)
  const id = delegated ? await hostedDemoId(env, article, create) : await discussionId(env, article, create, mapping)
  if (!write) {
    const parent = url.searchParams.get('parent')
    if (parent && id) {
      return Response.json(
        await replies(
          viewer?.client ?? article.client,
          parent,
          {before: url.searchParams.get('replyBefore'), after: url.searchParams.get('replyAfter')},
          id,
          article,
        ),
      )
    }
    const rawLimit = Number(url.searchParams.get('limit'))
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 15 ? rawLimit : 15
    const thread = id
      ? await readThread(viewer?.client ?? article.client, id, article, {
          after: url.searchParams.get('after'),
          before: url.searchParams.get('before'),
          limit,
        })
      : null
    return Response.json({login: viewer?.login ?? null, thread, origin: article.identity.origin})
  }
  if (!id || !author) throw new HttpError(409, 'Discussion is unavailable.')
  const result = await mutate(author.client, id, data, article)
  article.publicReads.delete(id)
  return Response.json({ok: true, ...result})
}
async function route(request: Request, env: Env, ctx?: Lifetime) {
  const url = new URL(request.url)
  if (url.pathname === demoPath) return demoDiscussion(request, url, env, ctx)
  if (url.pathname.startsWith('/api/status/') && request.method === 'GET') return commentsStatus(url, env, ctx)
  if (url.pathname === '/api/thread') return api(request, env, url, ctx)
  if (url.pathname === '/auth/viewer' || url.pathname === '/auth/pages') {
    requireCommunityOrigin(url, env)
    if (request.method !== 'GET') throw new HttpError(405, 'Unsupported method.')
    return url.pathname === '/auth/viewer' ? communityViewer(request, env) : communityPages(url, env)
  }
  if (url.pathname === '/auth/exchange' && request.method === 'POST') {
    requireSameOrigin(request)
    return exchangeEmbed(request, env)
  }
  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    requireSameOrigin(request)
    return logout(request, env)
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Unsupported method.')
  if (url.pathname === '/auth/login') return authorize(request, env)
  if (url.pathname === '/auth/callback') return callback(request, env)
  const asset = await env.ASSETS.fetch(request)
  const response = new Response(asset.body, asset)
  if (!response.headers.get('content-type')?.includes('text/html')) return response
  let ancestors = "'none'"
  if (url.pathname === '/thread/' && url.searchParams.get('embed') === '1') {
    const {article} = threadParams(url)
    ancestors = embedOrigin(url, article, request.headers.get('Referer'))
  }
  response.headers.set('Content-Security-Policy', "object-src 'none'; base-uri 'self'; frame-ancestors " + ancestors)
  return response
}
export default {
  async fetch(request: Request, env: Env, ctx?: Lifetime) {
    let response: Response
    try {
      response = await route(request, env, ctx)
    } catch (e) {
      const backoff = githubBackoff(e)
      const status = e instanceof HttpError ? e.status : (backoff?.status ?? 502)
      const upstream = e && typeof e === 'object' && 'status' in e ? Number(e.status) : 0
      if (!backoff && !(e instanceof HttpError) && [401, 403, 404].includes(upstream)) resetAppCache()
      const message =
        e instanceof HttpError
          ? e.message
          : status === 429
            ? 'GitHub rate limit reached. Try again later.'
            : upstream === 404
              ? 'Check the GitHub App installation, Pages configuration and repository permissions.'
              : upstream === 403
                ? 'GitHub denied access.'
                : 'GitHub or the comments service is unavailable. Try again later.'
      response = Response.json({error: message}, {status})
      if (backoff) response.headers.set('Retry-After', String(backoff.seconds))
    }
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.headers.set('X-Content-Type-Options', 'nosniff')
    return response
  },
}
