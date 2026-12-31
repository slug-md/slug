import {timingSafeEqual} from 'node:crypto'
import {discussionId, verifyArticle, type Lifetime} from './github'
import {HttpError, type Env} from './runtime'
import {threadState} from './session'

const origin = 'https://comments.slug.md'
export const demoPath = '/api/demo/discussion'
const demoRepoId = 1519795280
const keyPattern = /^[A-Za-z0-9_-]{43}$/
type Article = Awaited<ReturnType<typeof verifyArticle>>

// Use the repository ID and the installation identity verified by GitHub.
// A missing key or a stale local mapping must never enable a second creator.
export function delegatesDemo(url: URL, article: Article) {
  if (article.repoId !== demoRepoId) return false
  if (article.recovery.slug === 'slug-md' && url.origin === origin) return false
  if (article.recovery.slug !== 'slug-md-dev' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new HttpError(403, 'Only the hosted Comments service can manage demo discussions.')
  return true
}

// The hosted Worker uses the same recovery scan, published opt-in and D1 creation
// lease as /api/thread. This endpoint cannot perform reader actions.
export async function demoDiscussion(request: Request, url: URL, env: Env, ctx?: Lifetime) {
  const key = env.DEMO_DISCUSSION_KEY
  const auth = request.headers.get('Authorization') ?? ''
  if (
    url.origin !== origin ||
    !key ||
    !keyPattern.test(key) ||
    !/^Bearer [A-Za-z0-9_-]{43}$/.test(auth) ||
    !timingSafeEqual(Buffer.from(auth), Buffer.from('Bearer ' + key))
  )
    throw new HttpError(403, 'Demo discussion access denied.')
  if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(405, 'Unsupported method.')
  const params = url.searchParams
  if (params.size !== 2 || !params.has('article') || !params.has('category'))
    throw new HttpError(400, 'Expected a demo article and category.')
  params.set('owner', 'slug-md')
  params.set('repo', 'demo')
  const article = await verifyArticle(url, env, ctx)
  if (article.repoId !== demoRepoId || article.recovery.slug !== 'slug-md')
    throw new HttpError(403, 'Unexpected demo repository or installation.')
  const {mapping} = await threadState(env, article.repoId, article.identity.decodedPath)
  const discussion = await discussionId(env, article, request.method === 'POST', mapping)
  return Response.json({article: article.identity.canonicalUrl, discussion})
}

// The loopback Worker has no production bindings. Send only the canonical
// identity and intent to one fixed destination, never the incoming request.
export async function hostedDemoId(env: Env, article: Article, create: boolean) {
  const key = env.DEMO_DISCUSSION_KEY
  if (!key || !keyPattern.test(key)) throw new HttpError(503, 'Demo discussion sharing is not configured.')
  const url = new URL(demoPath, origin)
  url.searchParams.set('article', article.identity.canonicalUrl)
  url.searchParams.set('category', article.category)
  const unavailable = new HttpError(503, 'Cannot resolve the hosted demo discussion. Try again shortly.')
  const response = await fetch(url, {
    method: create ? 'POST' : 'GET',
    headers: {Authorization: 'Bearer ' + key},
    redirect: 'manual',
    signal: AbortSignal.timeout(45000),
  }).catch(() => {
    throw unavailable
  })
  if (response.status === 403) throw new HttpError(403, 'The hosted service denied this demo discussion.')
  if (response.status === 409) throw new HttpError(409, 'Conflicting hosted demo discussions.')
  if (response.status === 422) throw new HttpError(422, 'Check the demo repository and discussion category.')
  if (response.status === 429) throw new HttpError(429, 'GitHub rate limit reached. Try again later.')
  if (response.status !== 200) throw unavailable
  const result: unknown = await response.json().catch(() => null)
  if (!result || typeof result !== 'object' || !('article' in result) || !('discussion' in result)) throw unavailable
  if (result.article !== article.identity.canonicalUrl) throw unavailable
  const id = result.discussion
  if (id === null && !create) return null
  if (typeof id !== 'string' || !/^[A-Za-z0-9_=-]{1,256}$/.test(id)) throw unavailable
  return id
}
