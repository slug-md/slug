import {isInterfaceLanguage} from '@slug/contract'
import {createCipheriv, createDecipheriv, randomBytes, createHash} from 'node:crypto'
import {WorkerOctokit} from './octokit'
import {HttpError, threadParams, type Env} from './runtime'

const day = 86400
function isLoopbackHttp(url: URL) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return (
    url.protocol === 'http:' &&
    (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host))
  )
}
function cookieConfig(url: URL) {
  if (isLoopbackHttp(url)) {
    return {session: 'slug', state: 'slug-oauth', secure: false, sessionSameSite: 'Lax'} as const
  }
  return {session: '__Host-slug', state: '__Host-slug-oauth', secure: true, sessionSameSite: 'None'} as const
}
const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
function getCookie(r: Request, name: string) {
  return (
    r.headers
      .get('cookie')
      ?.split(';')
      .map(x => x.trim())
      .find(x => x.startsWith(name + '='))
      ?.slice(name.length + 1) ?? ''
  )
}
function cookie(name: string, value: string, age: number, sameSite: string, secure: boolean) {
  return (
    name +
    '=' +
    value +
    '; Path=/;' +
    (secure ? ' Secure;' : '') +
    ' HttpOnly; Max-Age=' +
    age +
    '; SameSite=' +
    sameSite
  )
}
interface Credentials {
  access_token: string
  refresh_token?: string
  expires: number
  githubId?: number
  githubProfile?: {
    name: string | null
    bio: string | null
    website: string | null
    avatarUrl: string | null
    observedAt: number
  }
}
function key(env: Env) {
  const buffer = Buffer.from(env.SESSION_KEY ?? '', 'base64')
  if (buffer.length !== 32)
    throw new HttpError(
      503,
      'SESSION_KEY must be a base64-encoded 32-byte key. Restart the Worker after updating its secrets.',
    )
  return buffer
}
function seal(env: Env, tokens: Credentials) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(env), iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
}
function open(env: Env, data: string): Credentials {
  const bytes = Buffer.from(data, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key(env), bytes.subarray(0, 12))
  cipher.setAuthTag(bytes.subarray(12, 28))
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString())
}
async function exchange(env: Env, fields: Record<string, string>): Promise<Credentials> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {Accept: 'application/json'},
    body: new URLSearchParams({...fields, client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET}),
  })
  const data = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    error?: string
  }
  if (!res.ok || !data.access_token)
    throw new HttpError(res.status >= 500 ? 503 : 401, 'GitHub authorization failed. Please sign in again.')
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires: data.expires_in ? Date.now() + 1000 * data.expires_in : Number.MAX_SAFE_INTEGER,
  }
}
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const embedName = '__Host-slug-embed'

async function complete(env: Env, sessionId: string, challenge: string, destination: string, headers: Headers) {
  const code = randomBytes(32).toString('base64url')
  const nonce = randomBytes(18).toString('base64')
  await env.DB.batch([
    env.DB.prepare('DELETE FROM embed_codes WHERE expires <= ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO embed_codes(id,challenge,session_id,expires) VALUES (?,?,?,?)').bind(
      digest(code),
      challenge,
      sessionId,
      Date.now() + 60000,
    ),
  ])
  headers.delete('Location')
  headers.set('Content-Type', 'text/html; charset=utf-8')
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`,
  )
  // Only the initiating comments frame can read this document. Never send a credential in a message.
  const thread = destination.replaceAll('&', '&amp;')
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Signed in · Slug</title>
    <p>Signed in. You can return to the article or <a href="${thread}">continue on the thread page</a>.</p>
    <script nonce="${nonce}">
      const link = document.querySelector('a')
      if (!window.opener) location.replace(link.href)
      else {
        document.documentElement.dataset.exchange = '${code}'
        window.opener.postMessage('auth-ready', location.origin)
        setTimeout(() => location.replace(link.href), 60000)
      }
    </script></html>`,
    {headers},
  )
}

export async function exchangeEmbed(req: Request, env: Env) {
  const data = await req.json().catch(() => null)
  if (
    !data ||
    typeof data !== 'object' ||
    !('code' in data) ||
    !('verifier' in data) ||
    typeof data.code !== 'string' ||
    typeof data.verifier !== 'string' ||
    !tokenPattern.test(data.code) ||
    !tokenPattern.test(data.verifier)
  )
    throw new HttpError(400, 'Invalid sign-in request.')
  const row = await env.DB.prepare(
    'DELETE FROM embed_codes WHERE id=? AND challenge=? AND expires>? RETURNING session_id',
  )
    .bind(digest(data.code), digest(data.verifier), Date.now())
    .first<{session_id: string}>()
  if (!row) throw new HttpError(401, 'Sign-in expired. Please try again.')
  const id = randomBytes(32).toString('base64url')
  const result = await env.DB.prepare(
    'INSERT INTO embed_sessions(id,session_id) SELECT ?,id FROM sessions WHERE id=? AND expires>?',
  )
    .bind(digest(id), row.session_id, Date.now())
    .run()
  if (!result.meta.changes) throw new HttpError(401, 'Session expired. Please sign in again.')
  return Response.json(
    {ok: true},
    {headers: {'Set-Cookie': cookie(embedName, id, 30 * day, 'None', true) + '; Partitioned'}},
  )
}

export function requireCommunityOrigin(url: URL, env: Env) {
  if (url.origin !== env.COMMUNITY_ORIGIN || (url.protocol !== 'https:' && !isLoopbackHttp(url))) {
    throw new HttpError(403, 'Community sign-in is unavailable on this origin.')
  }
}

const communityId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

function readerDestination(path: string) {
  const parts = path.split('/')
  if (parts.length !== 4 || parts[0] || parts[1] !== 'articles' || !communityId.test(parts[2])) return
  // The reader uses an encoded Unicode slug of at most 80 code points.
  // Rebuild the path and supply our own fragment, never accept a redirect URL.
  if (parts[3].length > 960) return
  let slug: string
  try {
    slug = decodeURIComponent(parts[3])
  } catch {
    return
  }
  if (
    Array.from(slug).length > 80 ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(slug)
  )
    return
  return '/articles/' + parts[2] + '/' + encodeURIComponent(slug) + '#comments'
}

function loginDestination(url: URL, env: Env) {
  const params = url.searchParams
  if (params.has('community')) {
    requireCommunityOrigin(url, env)
    // Construct only known local routes. In particular, no embed challenge or return URL.
    if (params.get('community') === '1') {
      if (params.size === 1) return '/'
      const topic = params.get('topic')
      if (topic && /^[a-z0-9-]{1,30}$/.test(topic)) {
        if (params.size === 2) return '/topics/' + topic
        if (params.size === 3 && params.get('new') === '1') return '/new?topic=' + topic
      }
      if (params.size === 2) {
        if (params.get('new') === '1') return '/?new=1'
        if (params.get('following') === '1') return '/following'
        if (params.get('bookmarks') === '1') return '/bookmarks'
        if (params.get('topics') === '1') return '/topics'
        const profile = params.get('profile')
        if (profile && /^[1-9]\d*$/.test(profile) && Number.isSafeInteger(Number(profile))) return '/users/' + profile
        const post = params.get('post')
        if (post && communityId.test(post)) return '/?post=' + post
        const reader = params.get('reader')
        const destination = reader && readerDestination(reader)
        if (destination) return destination
      }
    }
    throw new HttpError(400, 'Invalid community sign-in request.')
  }
  const thread = new URLSearchParams(threadParams(url))
  const lang = params.get('lang')
  if (isInterfaceLanguage(lang)) thread.set('lang', lang)
  return '/thread/?' + thread
}

export async function authorize(req: Request, env: Env) {
  const url = new URL(req.url)
  const cookies = cookieConfig(url)
  const destination = loginDestination(url, env)
  // Fail before starting OAuth if this Worker cannot store the session.
  key(env)
  const challenge = url.searchParams.get('challenge')
  if (challenge !== null) {
    if (!tokenPattern.test(challenge)) throw new HttpError(400, 'Invalid sign-in challenge.')
    const raw = getCookie(req, cookies.session)
    if (raw && (await getViewer(req, env, true)))
      return complete(env, digest(raw), challenge, destination, new Headers())
  }
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE expires <= ?').bind(Date.now()),
    env.DB.prepare('DELETE FROM sessions WHERE expires <= ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO oauth_states(id,destination,expires,challenge) VALUES (?,?,?,?)').bind(
      digest(url.origin + '\n' + state + verifier),
      destination,
      Date.now() + 600000,
      challenge,
    ),
  ])
  const github = new URL('https://github.com/login/oauth/authorize')
  github.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    state,
    redirect_uri: url.origin + '/auth/callback',
    code_challenge: digest(verifier),
    code_challenge_method: 'S256',
  }).toString()
  return new Response(null, {
    status: 302,
    headers: {Location: github.href, 'Set-Cookie': cookie(cookies.state, verifier, 600, 'Lax', cookies.secure)},
  })
}
export async function callback(req: Request, env: Env) {
  const url = new URL(req.url)
  const cookies = cookieConfig(url)
  const verifier = getCookie(req, cookies.state)
  const state = url.searchParams.get('state')
  if (!verifier || !state) throw new HttpError(400, 'Missing login state. Restart sign-in.')
  const row = await env.DB.prepare('DELETE FROM oauth_states WHERE id=? AND expires>? RETURNING destination,challenge')
    .bind(digest(url.origin + '\n' + state + verifier), Date.now())
    .first<{destination: string; challenge: string | null}>()
  if (!row) throw new HttpError(400, 'Login expired or already used. Restart sign-in.')
  if (!row.destination.startsWith('/thread/?')) requireCommunityOrigin(url, env)
  const tokens = await exchange(env, {
    code: url.searchParams.get('code') ?? '',
    code_verifier: verifier,
    redirect_uri: url.origin + '/auth/callback',
  })
  const {data: user} = await new WorkerOctokit({auth: tokens.access_token}).request('GET /user')
  // The authenticated user response also includes private account information.
  // Keep only the public fields needed on a shared Community origin.
  const githubProfile =
    url.origin === env.COMMUNITY_ORIGIN
      ? {
          name: typeof user.name === 'string' ? user.name : null,
          bio: typeof user.bio === 'string' ? user.bio : null,
          website: typeof user.blog === 'string' ? user.blog : null,
          avatarUrl: typeof user.avatar_url === 'string' ? user.avatar_url : null,
          observedAt: Date.now(),
        }
      : undefined
  const credentials = seal(env, {...tokens, githubId: Number(user.id), githubProfile})
  const id = randomBytes(32).toString('base64url')
  await env.DB.prepare('INSERT INTO sessions(id,login,credentials,expires) VALUES (?,?,?,?)')
    .bind(digest(id), user.login, credentials, Date.now() + 30 * day * 1000)
    .run()
  const headers = new Headers({Location: row.destination})
  headers.append('Set-Cookie', cookie(cookies.state, '', 0, 'Lax', cookies.secure))
  headers.append('Set-Cookie', cookie(cookies.session, id, 30 * day, cookies.sessionSameSite, cookies.secure))
  if (row.challenge) return complete(env, digest(id), row.challenge, row.destination, headers)
  return new Response(null, {status: 303, headers})
}

// Resolve the partitioned cookie inside the read or delete, using the same
// primary-key indexes. A live first-party session always takes precedence.
function sessionFilter(raw: string, embedded: string, now: number) {
  if (!embedded) return {sql: 'id=?', values: [digest(raw)]}
  const linked = '(SELECT session_id FROM embed_sessions WHERE id=?)'
  if (!raw) return {sql: 'id=' + linked, values: [digest(embedded)]}
  return {
    sql: 'id=COALESCE((SELECT id FROM sessions WHERE id=? AND expires>?), ' + linked + ')',
    values: [digest(raw), now, digest(embedded)],
  }
}

export async function logout(req: Request, env: Env) {
  const cookies = cookieConfig(new URL(req.url))
  const raw = getCookie(req, cookies.session)
  const embedded = getCookie(req, embedName)
  if (raw || embedded) {
    const {sql, values} = sessionFilter(raw, embedded, Date.now())
    await env.DB.prepare('DELETE FROM sessions WHERE ' + sql)
      .bind(...values)
      .run()
  }
  const headers = new Headers()
  headers.append('Set-Cookie', cookie(cookies.session, '', 0, cookies.sessionSameSite, cookies.secure))
  if (embedded) headers.append('Set-Cookie', cookie(embedName, '', 0, 'None', true) + '; Partitioned')
  return Response.json({ok: true}, {headers})
}
type Session = {id: string; login: string; credentials: string}

function activeSession(req: Request, firstPartyOnly = false) {
  if (!req.headers.has('cookie')) return null
  const raw = getCookie(req, cookieConfig(new URL(req.url)).session)
  const embedded = firstPartyOnly ? '' : getCookie(req, embedName)
  if (!raw && !embedded) return null
  const now = Date.now()
  const {sql, values} = sessionFilter(raw, embedded, now)
  return {sql: sql + ' AND expires>?', values: [...values, now]}
}

async function loadSession(req: Request, env: Env, firstPartyOnly: boolean) {
  const filter = activeSession(req, firstPartyOnly)
  if (!filter) return null
  return env.DB.prepare('SELECT id,login,credentials FROM sessions WHERE ' + filter.sql)
    .bind(...filter.values)
    .first<Session>()
}

export async function communityViewer(req: Request, env: Env) {
  // Use the snapshot from sign-in. Never refresh a GitHub access token here.
  const row = await loadSession(req, env, true)
  if (!row) return Response.json({viewer: null})
  const {githubId: id, githubProfile} = open(env, row.credentials)
  if (!id || !Number.isSafeInteger(id) || id <= 0) return Response.json({viewer: null})
  return Response.json({viewer: {id, login: row.login}, githubProfile})
}

export async function getViewer(req: Request, env: Env, firstPartyOnly = false) {
  const row = await loadSession(req, env, firstPartyOnly)
  return row && viewerFromSession(env, row)
}

// On reads, resolve both primary keys in one D1 round trip. Starting with a
// single row keeps a valid login on empty threads and the mapping on logout.
// Writes have already authenticated before looking up the repository.
export async function threadState(env: Env, repoId: number, path: string, req?: Request) {
  const filter = req && activeSession(req)
  if (!filter) {
    const mapping = await env.DB.prepare('SELECT discussion FROM threads WHERE repo_id=? AND path=?')
      .bind(repoId, path)
      .first<{discussion: string | null}>()
    return {mapping, viewer: null}
  }
  type State = (Session | {id: null}) & {repo_id: number | null; discussion: string | null}
  const row = await env.DB.prepare(
    'SELECT repo_id,discussion,id,login,credentials FROM (SELECT 1) ' +
      'LEFT JOIN threads ON repo_id=? AND path=? LEFT JOIN sessions ON ' +
      filter.sql,
  )
    .bind(repoId, path, ...filter.values)
    .first<State>()
  if (!row) throw new HttpError(503, 'Cannot read the thread state.')
  return {
    mapping: row.repo_id === null ? null : {discussion: row.discussion},
    viewer: row.id === null ? null : await viewerFromSession(env, row),
  }
}

async function viewerFromSession(env: Env, row: Session) {
  let tokens = open(env, row.credentials)
  if (tokens.expires < Date.now() + 60000) {
    if (!tokens.refresh_token) return null
    const {id} = row
    const lease = Date.now() + 60000
    const claim = await env.DB.prepare(
      'UPDATE sessions SET refresh_lock=? WHERE id=? AND credentials=? AND refresh_lock < ?',
    )
      .bind(lease, id, row.credentials, Date.now())
      .run()
    if (!claim.meta.changes) throw new HttpError(503, 'Your session is refreshing. Try again.')
    try {
      const refreshed = await exchange(env, {grant_type: 'refresh_token', refresh_token: tokens.refresh_token})
      tokens = {...refreshed, githubId: tokens.githubId, githubProfile: tokens.githubProfile}
      await env.DB.prepare('UPDATE sessions SET credentials=?,refresh_lock=0 WHERE id=? AND refresh_lock=?')
        .bind(seal(env, tokens), id, lease)
        .run()
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        await env.DB.prepare('DELETE FROM sessions WHERE id=? AND refresh_lock=?').bind(id, lease).run()
        return null
      }
      throw error
    }
  }
  let client: InstanceType<typeof WorkerOctokit> | undefined
  return {
    login: row.login,
    get client() {
      return (client ??= new WorkerOctokit({auth: tokens.access_token}))
    },
  }
}
