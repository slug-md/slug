import {createPrivateKey} from 'node:crypto'
import {App} from '@octokit/app'
import type {Octokit} from '@octokit/core'
import {WorkerOctokit} from './octokit'
import {
  DEFAULT_CATEGORY,
  validCategory,
  validCommunityOwner,
  validCommunityRepo,
  ARTICLE_ROUTE_SEGMENT,
  COMMENTS_MANIFEST,
  MANIFEST_MAX_BYTES,
  REACTION_CONTENTS,
  normalizeDiscussionTitle,
  parseIncomingArticleUrl,
  parsePagesBaseUrl,
  publishedArticle,
  type ArticleMetadata,
} from '@slug/contract'
import {HttpError, threadParams, type Env} from './runtime'
import type {Thread, Comment, Entry, Page, SubjectUpdate} from '../src/types'
import type {ExecutionContext} from '@cloudflare/workers-types'

export type Lifetime = Pick<ExecutionContext, 'waitUntil'>
type Pending<T> = Map<string, {promise: Promise<T>; until: number}>

// Overlapping public reads can share parsed data, never request-owned streams.
// Keep the producer alive if its caller disconnects. A canceled invocation
// must not leave future callers waiting on an abandoned promise.
function shareRead<T>(pending: Pending<T>, key: string, ctx: Lifetime | undefined, read: () => Promise<T>) {
  const current = pending.get(key)
  if (current && current.until > Date.now()) return current.promise
  if (!ctx || (!current && pending.size >= 64)) return read()
  const promise = read().finally(() => {
    if (pending.get(key)?.promise === promise) pending.delete(key)
  })
  pending.set(key, {promise, until: Date.now() + 10_000})
  // Callers still receive the original error through the awaited promise.
  ctx.waitUntil(promise.catch(() => undefined))
  return promise
}

// Never cache reader credentials, personalized responses or discussion bodies.
// Octokit shares its installation token cache through the App instance.
let instance: {id: string; key: string; app: App} | undefined
type Configuration = Awaited<ReturnType<typeof loadRepository>>
const repositories = new Map<string, Configuration>()
const setups: Pending<Configuration> = new Map()
export function resetAppCache() {
  repositories.clear()
  setups.clear()
  instance = undefined
}
function application(env: Env) {
  if (instance?.id === env.GITHUB_APP_ID && instance.key === env.GITHUB_PRIVATE_KEY) return instance.app
  resetAppCache()
  const pem = env.GITHUB_PRIVATE_KEY.replace(/\\n/g, '\n')
  const privateKey = pem.includes('BEGIN RSA PRIVATE KEY')
    ? createPrivateKey(pem).export({format: 'pem', type: 'pkcs8'}).toString()
    : pem
  const app = new App({appId: env.GITHUB_APP_ID, privateKey, Octokit: WorkerOctokit})
  instance = {id: env.GITHUB_APP_ID, key: env.GITHUB_PRIVATE_KEY, app}
  return app
}

// Community refreshes run without a reader session. Read the current repository
// and Pages settings even when the thread cache is warm or Discussions is off.
export async function communityPages(url: URL, env: Env) {
  const owner = url.searchParams.get('owner')
  const repo = url.searchParams.get('repo')
  if (url.searchParams.size !== 2 || !validCommunityOwner(owner) || !validCommunityRepo(repo))
    throw new HttpError(400, 'Invalid repository.')

  const params = {owner, repo, request: {redirect: 'manual' as const}}
  const app = application(env)
  const ineligible = new HttpError(422, 'A public GitHub Pages site on a personal repository is required.')
  // Octokit returns manual redirects as successful responses. Never follow a
  // renamed repository or let incomplete responses remove a previously verified site.
  function checked<T>(response: {status: number; data: T}) {
    if (response.status === 301 || response.status === 308) throw ineligible
    if (response.status !== 200) throw new HttpError(502, 'Could not verify the GitHub Pages site.')
    return response.data
  }
  try {
    const installation = checked(await app.octokit.request('GET /repos/{owner}/{repo}/installation', params))
    if (!Number.isSafeInteger(installation.id) || installation.id <= 0)
      throw new HttpError(502, 'Incomplete GitHub App installation information.')
    const client = await app.getInstallationOctokit(installation.id)
    const repository = checked(await client.request('GET /repos/{owner}/{repo}', params))
    const account = repository.owner
    if (
      !Number.isSafeInteger(repository.id) ||
      repository.id <= 0 ||
      !Number.isSafeInteger(account?.id) ||
      account.id <= 0 ||
      !validCommunityOwner(account.login) ||
      !validCommunityRepo(repository.name) ||
      typeof account.type !== 'string' ||
      typeof repository.private !== 'boolean' ||
      typeof repository.has_pages !== 'boolean'
    )
      throw new HttpError(502, 'Incomplete GitHub repository information.')
    if (
      repository.private ||
      repository.disabled ||
      (repository.visibility !== undefined && repository.visibility !== 'public') ||
      !repository.has_pages ||
      account.type !== 'User' ||
      account.login.toLowerCase() !== owner.toLowerCase() ||
      repository.name.toLowerCase() !== repo.toLowerCase()
    )
      throw ineligible

    const pages = checked(await client.request('GET /repos/{owner}/{repo}/pages', params))
    if (pages.public === false) throw ineligible
    if (pages.public !== true || typeof pages.html_url !== 'string' || !pages.html_url)
      throw new HttpError(502, 'Incomplete GitHub Pages information.')
    // Match the generator's HTTP-to-HTTPS normalization for inherited custom domains.
    const base = parsePagesBaseUrl(pages.html_url.replace(/^http:\/\//i, 'https://'), {disallowedOrigin: url.origin})
    if (!base.ok) throw ineligible
    const hostname = new URL(base.value.origin).hostname
    if (!hostname.includes('.') || hostname.endsWith('.')) throw ineligible
    return Response.json({
      repoId: repository.id,
      ownerId: account.id,
      owner: account.login,
      repo: repository.name,
      baseUrl: base.value.baseUrl,
    })
  } catch (error) {
    // Only an explicit ineligibility response can withdraw a connected blog.
    // A missing route on an older Comments deployment returns an ordinary 404.
    if (error && typeof error === 'object' && 'status' in error && error.status === 404) throw ineligible
    throw error
  }
}

type Repository = {
  id: string
  databaseId: number
  isPrivate: boolean
  hasDiscussionsEnabled: boolean
  discussionCategories: {nodes: {id: string; slug: string}[]}
}
async function loadRepository(app: App, owner: string, repo: string) {
  const installation = await app.octokit.request('GET /repos/{owner}/{repo}/installation', {owner, repo})
  const client = await app.getInstallationOctokit(installation.data.id)
  const [{repository}, {data: pages}] = await Promise.all([
    client.graphql<{repository: Repository}>(
      'query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){id databaseId isPrivate hasDiscussionsEnabled discussionCategories(first:100){nodes{id slug}}}}',
      {owner, repo},
    ),
    client.request('GET /repos/{owner}/{repo}/pages', {owner, repo}),
  ])
  if (!repository?.databaseId || repository.isPrivate || !repository.hasDiscussionsEnabled || !pages.html_url)
    throw new HttpError(422, 'Enable GitHub Pages and Discussions on a public repository.')
  const slug = installation.data.app_slug
  if (!slug) throw new HttpError(502, 'Cannot identify the installed GitHub App.')
  const recovery: Recovery = {slug: slug.toLowerCase(), scans: new Map()}
  const pagesBase = parsePagesBaseUrl(pages.html_url)
  const publicReads: Pending<ThreadNode> = new Map()
  const pageSizes = new Map<string, number>()
  return {client, repository, pagesBase, expires: Date.now() + 600_000, recovery, publicReads, pageSizes}
}

function configuration(env: Env, owner: string, repo: string, ctx: Lifetime | undefined, fresh = false) {
  const app = application(env)
  const key = (owner + '/' + repo).toLowerCase()
  const cached = repositories.get(key)
  if (!fresh && cached && cached.expires > Date.now()) return cached
  return shareRead(setups, key, ctx, async () => {
    try {
      const config = await loadRepository(app, owner, repo)
      if (app !== instance?.app || repositories.get(key) !== cached) return config
      if (
        cached &&
        cached.repository.id === config.repository.id &&
        cached.pagesBase.ok &&
        config.pagesBase.ok &&
        cached.pagesBase.value.baseUrl === config.pagesBase.value.baseUrl &&
        cached.recovery.slug === config.recovery.slug
      ) {
        config.recovery = cached.recovery
        config.pageSizes = cached.pageSizes
      }
      if (!repositories.has(key) && repositories.size >= 256) repositories.delete(repositories.keys().next().value!)
      repositories.set(key, config)
      return config
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
      if ((status === 404 || status === 422) && app === instance?.app && repositories.get(key) === cached)
        repositories.delete(key)
      throw error
    }
  })
}
// Report only readiness for a public Pages site. Never return installation or repository metadata.
export async function commentsStatus(url: URL, env: Env, ctx?: Lifetime) {
  const match = /^\/api\/status\/([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})$/i.exec(url.pathname)
  const category = url.searchParams.get('category') ?? DEFAULT_CATEGORY
  if (!match || !validCategory(category)) throw new HttpError(400, 'Invalid repository or category.')
  try {
    const {repository} = await configuration(env, match[1], match[2], ctx, true)
    const enabled = repository.discussionCategories.nodes.some(item => item.slug === category)
    return Response.json(enabled ? {enabled} : {enabled, reason: 'category'})
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
    if (status === 404 || status === 422) return Response.json({enabled: false})
    throw error
  }
}

export async function verifyArticle(url: URL, env: Env, ctx?: Lifetime) {
  const {owner, repo, article, category} = threadParams(url)
  const config = await configuration(env, owner, repo, ctx)
  const {client, repository, pagesBase} = config
  // Reuse the parsed Pages base, but check the raw article URL and this
  // request's forbidden origin every time, including on a cache hit.
  const identity = pagesBase.ok && parseIncomingArticleUrl(article, pagesBase.value, {disallowedOrigin: url.origin})
  if (!identity || !identity.ok) throw new HttpError(403, 'Article is outside the published GitHub Pages site.')
  const categoryId = repository.discussionCategories.nodes.find(c => c.slug === category)?.id
  return {
    client,
    owner,
    repo,
    repoId: repository.databaseId,
    repositoryId: repository.id,
    base: pagesBase.value,
    recovery: config.recovery,
    publicReads: config.publicReads,
    pageSizes: config.pageSizes,
    ctx,
    category,
    categoryId,
    identity: identity.value,
  }
}
async function checkDestination(a: Article): Promise<ArticleMetadata> {
  const url = a.identity.origin + a.identity.encodedBasePath + '/' + COMMENTS_MANIFEST
  const denied = new HttpError(403, 'The published site has not enabled new discussions for this article and category.')
  const unavailable = new HttpError(503, 'Cannot verify the published comments manifest. Try again later.')
  try {
    const response = await fetch(url, {redirect: 'manual', signal: AbortSignal.timeout(8000)})
    if (response.status === 404) throw denied
    if (response.status !== 200 || !response.body) throw unavailable
    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: false})
    let bytes = 0
    let json = ''
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MANIFEST_MAX_BYTES) {
        await reader.cancel()
        throw unavailable
      }
      json += decoder.decode(value, {stream: true})
    }
    const record = publishedArticle(JSON.parse(json + decoder.decode()), a.identity.decodedPath, a.category)
    if (!record) throw denied
    return record
  } catch (error) {
    throw error instanceof HttpError ? error : unavailable
  }
}
function openingPost(a: Article, {title, description}: ArticleMetadata) {
  // Only labels from the published manifest may appear in the app-authored post.
  const escape = (text: string) => text.replace(/\s+/gu, ' ').replace(/[!-/:-@[-\x60{-~]/g, '\\$&')
  const url = a.identity.canonicalUrl
  const link = title ? '[' + escape(title) + '](<' + url + '>)' : '<' + url + '>'
  return description ? link + '\n\n' + escape(description) : link
}
type Article = Awaited<ReturnType<typeof verifyArticle>>
const reactionFields = 'reactionGroups{content viewerHasReacted reactors{totalCount}}'
const fields =
  'id url createdAt lastEditedAt deletedAt isMinimized authorAssociation viewerDidAuthor upvoteCount viewerHasUpvoted viewerCanUpvote author{login avatarUrl url} bodyHTML ' +
  reactionFields
const pageInfo = 'pageInfo{hasNextPage hasPreviousPage startCursor endCursor}'
type Candidate = {id: string; title: string; body: string; author: {__typename: string; login: string} | null}
type Paths = Map<string, string | null>
type Recovery = {slug: string; snapshot?: {expires: number; paths: Paths}; scans: Pending<Paths>}

function recordCandidate(paths: Map<string, string | null>, path: string, id: string | null) {
  if (paths.has(path) && paths.get(path) !== id) paths.set(path, null)
  else paths.set(path, id)
}

// A completed repository scan also caches empty paths for subsequent reads.
// Never cache partial results or reuse a negative result to authorize creation.
async function scanDiscussions(a: Article) {
  const paths = new Map<string, string | null>()
  const prefix = a.identity.decodedBasePath + '/' + ARTICLE_ROUTE_SEGMENT + '/'
  let after: string | null = null
  do {
    const result: {repository: {discussions: Page<Candidate>}} = await a.client.graphql(
      'query($owner:String!,$repo:String!,$after:String){repository(owner:$owner,name:$repo){' +
        'discussions(first:100,after:$after,orderBy:{field:CREATED_AT,direction:ASC}){nodes{id title body author{__typename login}} ' +
        pageInfo +
        '}}}',
      {owner: a.owner, repo: a.repo, after},
    )
    const page = result.repository.discussions
    for (const d of page.nodes) {
      if (d.author?.__typename !== 'Bot' || d.author.login.toLowerCase().replace(/\[bot\]$/, '') !== a.recovery.slug)
        continue
      // openingPost emits either <url> or [escaped title](<url>) on line one.
      const link = /^(?:<([^<>]+)>|\[.*\]\(<([^<>]+)>\))$/.exec(d.body.split(/\r?\n/, 1)[0]!)
      const parsed = link && parseIncomingArticleUrl(link[1] ?? link[2]!, a.base)
      const title = normalizeDiscussionTitle(d.title)
      const pathTitle = title.startsWith(prefix)
      if (!parsed?.ok) {
        if (pathTitle) recordCandidate(paths, title, null)
        continue
      }
      const path = parsed.value.decodedPath
      if (pathTitle && title !== path) {
        recordCandidate(paths, title, null)
        recordCandidate(paths, path, null)
      } else recordCandidate(paths, path, d.id)
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
    if (page.pageInfo.hasNextPage && !after) throw new HttpError(502, 'Incomplete Discussion results.')
  } while (after)
  a.recovery.snapshot = {paths, expires: Date.now() + 60_000}
  return paths
}

async function findExisting(a: Article, fresh: boolean) {
  const cached = a.recovery.snapshot
  const paths = fresh
    ? await scanDiscussions(a)
    : cached && cached.expires > Date.now()
      ? cached.paths
      : await shareRead(a.recovery.scans, 'all', a.ctx, () => scanDiscussions(a))
  const id = paths.get(a.identity.decodedPath)
  if (id === null) throw new HttpError(409, 'Conflicting GitHub Discussions. Check the article links and titles.')
  return id
}

export async function discussionId(env: Env, a: Article, create: boolean, row: {discussion: string | null} | null) {
  const keys = [a.repoId, a.identity.decodedPath]
  if (row?.discussion) return row.discussion
  let id = await findExisting(a, Boolean(row) || create)
  if (!id && !create) return null
  if (!id) {
    if (!a.categoryId) throw new HttpError(422, 'Missing GitHub discussion category: ' + a.category)
    const metadata = await checkDestination(a)
    const now = Date.now()
    const leaseUntil = now + 300_000
    const claim = await env.DB.prepare(
      'INSERT INTO threads(repo_id,path,lease_until) VALUES (?,?,?) ON CONFLICT(repo_id,path) DO UPDATE SET lease_until=excluded.lease_until WHERE threads.discussion IS NULL AND threads.lease_until < ?',
    )
      .bind(...keys, leaseUntil, now)
      .run()
    if (!claim.meta.changes) throw new HttpError(503, 'The discussion is being created. Try again shortly.')
    try {
      const r = await a.client.graphql<{createDiscussion: {discussion: {id: string}}}>(
        'mutation($input:CreateDiscussionInput!){createDiscussion(input:$input){discussion{id}}}',
        {
          input: {
            repositoryId: a.repositoryId,
            categoryId: a.categoryId,
            title: a.identity.discussionTitle,
            body: openingPost(a, metadata),
          },
          request: {signal: AbortSignal.timeout(30_000)},
        },
      )
      id = r.createDiscussion.discussion.id
      delete a.recovery.snapshot
    } catch (error) {
      // Release definite permission/validation failures. A timeout may have created
      // a discussion remotely, so keep its reservation until reconciled.
      if (error && typeof error === 'object' && 'status' in error && [401, 403, 422].includes(Number(error.status))) {
        await env.DB.prepare('DELETE FROM threads WHERE repo_id=? AND path=? AND discussion IS NULL AND lease_until=?')
          .bind(...keys, leaseUntil)
          .run()
      }
      throw error
    }
  }
  // A concurrent request may already have bound this path. Never overwrite it.
  const saved = await env.DB.prepare(
    'INSERT INTO threads(discussion,repo_id,path) VALUES (?,?,?) ON CONFLICT(repo_id,path) DO UPDATE SET discussion=excluded.discussion WHERE threads.discussion IS NULL OR threads.discussion=excluded.discussion',
  )
    .bind(id, ...keys)
    .run()
  if (!saved.meta.changes) throw new HttpError(409, 'Conflicting Discussion mapping.')
  return id
}
type ThreadNode = Thread & {repository: {id: string; isPrivate: boolean}}

const COMMENT_PAGE_SIZE = 15

function threadCommentsSelection(connArgs: string) {
  return (
    'comments(' +
    connArgs +
    '){totalCount ' +
    pageInfo +
    ' nodes{' +
    fields +
    ' replies(last:5){totalCount ' +
    pageInfo +
    ' nodes{' +
    fields +
    '}}}}'
  )
}

type Cursor = {after?: string | null; before?: string | null; limit?: number}
type Reader = Pick<Octokit, 'graphql'>
type ThreadContext = Pick<Article, 'client' | 'publicReads' | 'repositoryId' | 'pageSizes' | 'ctx'>
type ThreadWindow = Pick<ThreadNode, 'id' | 'repository' | 'comments'>

export function readThread(client: Reader, id: string, a: ThreadContext, cursor: Cursor = {}) {
  if (
    !cursor.after &&
    !cursor.before &&
    (cursor.limit ?? COMMENT_PAGE_SIZE) === COMMENT_PAGE_SIZE &&
    client === a.client
  ) {
    return shareRead(a.publicReads, id, a.ctx, () => fetchThread(client, id, a, cursor))
  }
  return fetchThread(client, id, a, cursor)
}

function verifyDiscussion<T extends ThreadWindow>(node: T | null, id: string, article: ThreadContext) {
  if (!node || node.id !== id || node.repository?.id !== article.repositoryId || node.repository.isPrivate)
    throw new HttpError(409, 'The mapped discussion has been moved or removed.')
  return node
}

async function fetchThread(client: Reader, id: string, a: ThreadContext, cursor: Cursor) {
  const pageSize = Math.min(COMMENT_PAGE_SIZE, Math.max(1, cursor.limit ?? COMMENT_PAGE_SIZE))
  const initial = !cursor.before && !cursor.after
  // Only the size of a previous window is retained. Query both ends together
  // when useful, without downloading short discussions twice.
  const tailLimit = initial && pageSize === COMMENT_PAGE_SIZE ? a.pageSizes.get(id) : undefined
  const useBefore = Boolean(cursor.before)
  const varDecl = useBefore ? '$before:String,$limit:Int!' : '$after:String,$limit:Int!'
  const connArgs = useBefore ? 'last:$limit,before:$before' : 'first:$limit,after:$after'
  const vars = useBefore
    ? {id, before: cursor.before, limit: pageSize}
    : {id, after: cursor.after || null, limit: pageSize, ...(tailLimit ? {tailLimit} : {})}

  const r = await client.graphql<{node: ThreadNode | null}>(
    'query($id:ID!,' +
      varDecl +
      (tailLimit ? ',$tailLimit:Int!' : '') +
      '){node(id:$id){... on Discussion{id url locked upvoteCount viewerHasUpvoted viewerCanUpvote ' +
      reactionFields +
      ' repository{id isPrivate} ' +
      threadCommentsSelection(connArgs) +
      (tailLimit ? ' tailComments:' + threadCommentsSelection('last:$tailLimit') : '') +
      '}}}',
    vars,
  )
  const node = verifyDiscussion(r.node, id, a)
  if (!initial) return node
  const first = node.comments
  const tail = node.tailComments
  if (tail) delete node.tailComments
  if (!first.pageInfo.hasNextPage) {
    if (pageSize === COMMENT_PAGE_SIZE) a.pageSizes.delete(id)
    return node
  }

  const remaining = (first.totalCount ?? 0) - first.nodes.length
  const needed = remaining > 0 ? Math.min(remaining, COMMENT_PAGE_SIZE) : COMMENT_PAGE_SIZE
  if (pageSize === COMMENT_PAGE_SIZE && needed !== tailLimit) {
    if (!tailLimit && a.pageSizes.size >= 128) a.pageSizes.delete(a.pageSizes.keys().next().value!)
    a.pageSizes.set(id, needed)
  }

  // A thread can grow, shrink or have different visibility for this reader.
  // Only use an aliased tail if it actually covers the live result.
  if (remaining > 0 && remaining <= COMMENT_PAGE_SIZE && first.pageInfo.endCursor) {
    const rest =
      tail && tail.nodes.length >= remaining ? tail : await readWindow(client, id, a, first.pageInfo.endCursor)
    const existingIds = new Set(first.nodes.map(c => c.id))
    node.comments = {
      totalCount: rest.totalCount ?? first.totalCount,
      nodes: [...first.nodes, ...rest.nodes.filter(c => !existingIds.has(c.id))],
      pageInfo: {...rest.pageInfo, hasPreviousPage: false, startCursor: first.pageInfo.startCursor ?? null},
    }
    if (!rest.pageInfo.hasNextPage) return node
  }
  node.tailComments = tail && tail.nodes.length === COMMENT_PAGE_SIZE ? tail : await readWindow(client, id, a)
  return node
}

// Cold reads and stale size hints use the original bounded second request.
// Recheck the repository in case the discussion moved between queries.
async function readWindow(client: Reader, id: string, a: ThreadContext, after?: string) {
  const result = await client.graphql<{node: ThreadWindow | null}>(
    'query($id:ID!,' +
      (after ? '$after:String,' : '') +
      '$limit:Int!){node(id:$id){... on Discussion{id repository{id isPrivate} ' +
      threadCommentsSelection(after ? 'first:$limit,after:$after' : 'last:$limit') +
      '}}}',
    {id, limit: COMMENT_PAGE_SIZE, ...(after ? {after} : {})},
  )
  return verifyDiscussion(result.node, id, a).comments
}
type DiscussionGuard = {id: string; locked: boolean; repository: {id: string; isPrivate: boolean}}
function checkThread(thread: DiscussionGuard | undefined, id: string, article: Article) {
  if (!thread || thread.id !== id || thread.repository.id !== article.repositoryId || thread.repository.isPrivate)
    throw new HttpError(403, 'Target belongs to another discussion or repository.')
}
export async function replies(
  client: Pick<Octokit, 'graphql'>,
  id: string,
  cursor: {after?: string | null; before?: string | null},
  discussion: string,
  article: Article,
) {
  const useBefore = Boolean(cursor.before)
  const varDecl = useBefore ? '$before:String' : '$after:String'
  const connArgs = useBefore ? 'last:20,before:$before' : 'first:20,after:$after'
  const vars = useBefore ? {id, before: cursor.before} : {id, after: cursor.after ?? null}

  const r = await client.graphql<{node: {discussion: DiscussionGuard; replies: Page<Entry>}}>(
    'query($id:ID!,' +
      varDecl +
      '){node(id:$id){... on DiscussionComment{discussion{id locked repository{id isPrivate}} replies(' +
      connArgs +
      '){totalCount ' +
      pageInfo +
      ' nodes{' +
      fields +
      '}}}}}',
    vars,
  )
  checkThread(r.node?.discussion, discussion, article)
  return r.node.replies
}
export async function mutate(client: Octokit, id: string, data: Record<string, unknown>, article: Article) {
  const rawTarget = data.target
  const isReactionOrUpvote = data.action === 'reaction' || data.action === 'upvote'
  const target =
    isReactionOrUpvote && (rawTarget === undefined || rawTarget === null)
      ? id
      : typeof rawTarget === 'string'
        ? rawTarget
        : ''
  const comment = Boolean(target) && target !== id
  const {node} = await client.graphql<{node: DiscussionGuard & {discussion?: DiscussionGuard; replyTo?: {id: string}}}>(
    'query($id:ID!){node(id:$id){... on Discussion{id locked repository{id isPrivate}} ... on DiscussionComment{discussion{id locked repository{id isPrivate}} replyTo{id}}}}',
    {id: comment ? target : id},
  )
  const thread = comment ? node?.discussion : node
  checkThread(thread, id, article)
  if (thread?.locked) throw new HttpError(403, 'This discussion is locked.')
  if (data.action === 'reply' && node.replyTo) throw new HttpError(400, 'Reply to a top-level comment.')
  if (data.action === 'reaction') {
    if (!target || !REACTION_CONTENTS.some(x => x === data.content) || typeof data.add !== 'boolean')
      throw new HttpError(400, 'Invalid reaction.')
    const op = data.add ? 'addReaction' : 'removeReaction'
    const type = data.add ? 'AddReactionInput' : 'RemoveReactionInput'
    const result = await client.graphql<{update: {subject: SubjectUpdate}}>(
      'mutation($input:' + type + '!){update:' + op + '(input:$input){subject{id ' + reactionFields + '}}}',
      {
        input: {subjectId: target, content: data.content},
      },
    )
    return {subject: result.update.subject}
  } else if (data.action === 'upvote') {
    if (!target || typeof data.add !== 'boolean') throw new HttpError(400, 'Invalid upvote.')
    const op = data.add ? 'addUpvote' : 'removeUpvote'
    const type = data.add ? 'AddUpvoteInput' : 'RemoveUpvoteInput'
    const result = await client.graphql<{update: {subject: SubjectUpdate}}>(
      'mutation($input:' + type + '!){update:' + op + '(input:$input){subject{upvoteCount viewerHasUpvoted}}}',
      {
        input: {subjectId: target},
      },
    )
    return {subject: {...result.update.subject, id: target}}
  } else {
    if (data.action === 'reply' && (!target || target === id)) throw new HttpError(400, 'Missing reply target.')
    const selection =
      data.action === 'reply' ? fields : fields + ' replies(last:5){totalCount ' + pageInfo + ' nodes{' + fields + '}}'
    const r = await client.graphql<{addDiscussionComment?: {comment?: Comment | Entry}}>(
      'mutation($input:AddDiscussionCommentInput!){addDiscussionComment(input:$input){comment{' + selection + '}}}',
      {
        input: {discussionId: id, body: data.body, ...(data.action === 'reply' ? {replyToId: target} : {})},
      },
    )
    return {comment: r?.addDiscussionComment?.comment}
  }
}
