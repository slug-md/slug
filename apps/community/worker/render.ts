import type {D1Database, R2Bucket} from '@cloudflare/workers-types'
import type {Session} from '../src/api'
import type {Filters} from '../src/Feed'
import {HttpError, type GitHubProfile} from '../src/model'
import {matchPage} from '../src/router'
import {articleUrl, feedUrl, postUrl, profileUrl} from '../src/urls'
import {feed, thread, uuid} from './forum'
import {getLibrary} from './bookmarks'
import {followingList, followStatus, isFollowing} from './follows'
import {topicInfo, topics} from './topics'
import {profile} from './profiles'
import {readArticle} from './reader'
import {listBlogs} from './blogs'

// Keep bindings and private identity data in the request. Only a loader's
// explicit return value is ever available to the browser.
export interface PageContext {
  db: D1Database
  articles?: R2Bucket
  commentsOrigin?: string
  url: URL
  session: Session
  github?: GitHubProfile
}

function page<const K extends string, const P>(view: K, props: P) {
  return {view, props}
}

function redirect(destination: string) {
  return {redirect: destination}
}

export async function loadPage(ctx: PageContext) {
  const {url, session, db} = ctx
  const match = matchPage(url)
  try {
    if (!match) throw new HttpError(404, 'Page not found.')
    if (url.pathname !== '/' && url.pathname.endsWith('/')) return redirect(url.pathname.slice(0, -1) + url.search)
    const {id = '', topic} = match.params
    const query = url.searchParams
    const cursor = query.get('cursor')
    switch (match.view) {
      case 'new': {
        const name = query.get('topic')
        return page('new', {session, topic: name && /^[a-z0-9-]{1,30}$/.test(name) ? name : ''})
      }
      case 'blogs':
        if (!session.viewer) throw new HttpError(401, 'Sign in to manage your blogs.')
        return page('blogs', {session, initial: await listBlogs(db, session.viewer), now: Date.now()})
      case 'authors': {
        if (!session.viewer) return page('authors', {session, signIn: true})
        const list = await followingList(db, session.viewer, cursor)
        return page('authors', {session, list, archive: !!cursor})
      }
      case 'bookmarks': {
        if (!session.viewer) return page('bookmarks', {session, signIn: true})
        const library = await getLibrary(db, query, session.viewer)
        const filters = {list: query.get('list'), kind: query.get('kind'), q: query.get('q')?.trim() || null}
        return page('bookmarks', {session, library, filters, archive: query.has('cursor'), now: Date.now()})
      }
      case 'topics': {
        const following = url.pathname === '/following/topics'
        if (following && !session.viewer) return page('topics', {session, signIn: true})
        const params = new URLSearchParams(query)
        if (following) params.set('scope', 'following')
        else params.delete('scope')
        const q = params.get('q')?.trim() || ''
        const archive = params.has('cursor')
        const list = await topics(db, params, session.viewer)
        return page('topics', {
          session,
          list,
          q,
          following,
          archive,
          canonical: url.origin + '/topics',
          now: Date.now(),
        })
      }
      case 'timeline':
        return await timeline(ctx, topic)
      case 'discussion':
        return await discussion(ctx, id)
      case 'article':
        return await reading(ctx, id)
      case 'member': {
        const author = Number(id)
        if (!Number.isSafeInteger(author) || author <= 0 || String(author) !== id)
          throw new HttpError(404, 'Profile not found.')
        const data = await profile(db, author, session.viewer, cursor, ctx.github)
        const destination = profileUrl(data.author, cursor)
        if (url.pathname !== profileUrl(data.author)) return redirect(destination)
        const follow = await followStatus(db, session.viewer, author)
        return page('member', {
          session,
          data,
          follow,
          canonical: url.origin + destination,
          archive: !!cursor,
          now: Date.now(),
        })
      }
    }
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return {view: 'error' as const, status: error.status, props: {error: error.message}}
  }
}

export type Page = Exclude<Awaited<ReturnType<typeof loadPage>>, {redirect: string}>

async function timeline(ctx: PageContext, routeTopic?: string) {
  const {db, url, session} = ctx
  const following = url.pathname === '/following'
  if (following && !session.viewer) return page('timeline', {session, signIn: true})
  const params = new URLSearchParams(url.search)
  if (following) params.set('scope', 'following')
  if (url.pathname === '/articles') params.set('kind', 'article')
  const topic = (routeTopic ?? params.get('topic') ?? '').toLowerCase() || null
  const scope = params.get('scope')
  if (scope !== null && scope !== 'following') throw new HttpError(400, 'Unknown feed scope.')
  const filters: Filters = {scope, topic, kind: params.get('kind'), q: params.get('q')?.trim() || null}
  const cursor = params.get('cursor')
  if (url.pathname === '/') {
    const id = params.get('post')
    if (id) return discussion(ctx, id)
    if (params.get('new') === '1') return redirect('/new')
  }
  if (!following && scope === 'following') return redirect(feedUrl({...filters, cursor}))
  if (url.pathname === '/' && !topic && filters.kind === 'article') return redirect(feedUrl({...filters, cursor}))
  if (topic) {
    if (!/^[a-z0-9-]{1,30}$/.test(topic)) throw new HttpError(404, 'Topic not found.')
    params.set('topic', topic)
    if (!following && (url.searchParams.has('topic') || routeTopic !== topic))
      return redirect(feedUrl({...filters, cursor}))
  }
  const [data, authors, followed, info] = await Promise.all([
    feed(db, params, session.viewer),
    following && session.viewer ? followingList(db, session.viewer, null, 5) : null,
    following ? topics(db, new URLSearchParams({scope: 'following'}), session.viewer, 5) : null,
    !following && topic ? topicInfo(db, topic, session.viewer) : null,
  ])
  const suggestions =
    following && !data.items.length && !cursor && !topic && !filters.q && !filters.kind
      ? (await topics(db, new URLSearchParams(), session.viewer, 5)).items
      : []
  const canonical = url.origin + feedUrl({...filters, cursor})
  return page('timeline', {
    session,
    data,
    authors,
    followed,
    info,
    suggestions,
    filters,
    canonical,
    archive: !!cursor,
    now: Date.now(),
  })
}

function byline({db, session: {viewer}}: PageContext, authorId: number) {
  return viewer && viewer.id !== authorId ? isFollowing(db, viewer, authorId) : null
}

async function discussion(ctx: PageContext, id: string) {
  const {db, url, session} = ctx
  const cursor = url.searchParams.get('cursor')
  if (!uuid.test(id)) throw new HttpError(404, 'Discussion not found.')
  const focus = url.searchParams.get('comment')
  const data = await thread(db, id, session.viewer, cursor, focus)
  const path = postUrl(id, data.post.title)
  const destination = path + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
  if (path !== url.pathname) return redirect(focus ? path + '?comment=' + encodeURIComponent(focus) : destination)
  const following = await byline(ctx, data.post.author.id)
  return page('discussion', {
    session,
    data,
    following,
    canonical: url.origin + destination,
    archive: !!cursor || !!focus,
    now: Date.now(),
  })
}

async function reading(ctx: PageContext, id: string) {
  const {db, articles, session, url, commentsOrigin} = ctx
  if (!uuid.test(id)) throw new HttpError(404, 'Article not found.')
  const data = await readArticle(db, articles, id, url.origin, commentsOrigin, session.viewer)
  const path = articleUrl(id, data.article.title)
  if (path !== url.pathname) return redirect(path)
  const following = await byline(ctx, data.article.author.id)
  return page('article', {session, data, following, path, now: Date.now()})
}
