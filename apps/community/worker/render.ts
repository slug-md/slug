import {AsyncLocalStorage} from 'node:async_hooks'
import type {D1Database, R2Bucket} from '@cloudflare/workers-types'
import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../src/api'
import {HttpError, type GitHubProfile} from '../src/model'
import {articleUrl, feedUrl, postUrl, profileUrl} from '../src/urls'
import {feed, thread, uuid} from './forum'
import {getLibrary} from './bookmarks'
import {followingList, followStatus, isFollowing} from './follows'
import {topicInfo, topics} from './topics'
import {profile} from './profiles'
import {readArticle} from './reader'
import {listBlogs} from './blogs'

// Pages Router loaders run inside the enclosing Worker request. Bindings
// and credentials must never become part of the serialized page props.
export const rendering = new AsyncLocalStorage<{
  db: D1Database
  articles?: R2Bucket
  commentsOrigin?: string
  url: URL
  session: Session
  github?: GitHubProfile
}>()

function context() {
  const request = rendering.getStore()
  if (!request) throw new Error('Missing Community request context.')
  return request
}

function redirect(destination: string) {
  return {redirect: {destination, permanent: true}}
}

function pageError({res}: GetServerSidePropsContext, error: unknown) {
  if (!(error instanceof HttpError)) throw error
  res.statusCode = error.status
  return {props: {error: error.message}}
}

export function newPost() {
  const {session, url} = context()
  const topic = url.searchParams.get('topic')
  return {props: {session, topic: topic && /^[a-z0-9-]{1,30}$/.test(topic) ? topic : ''}}
}

export async function blogs(ctx: GetServerSidePropsContext) {
  const {db, session} = context()
  try {
    if (!session.viewer) throw new HttpError(401, 'Sign in to manage your blogs.')
    return {props: {session, initial: await listBlogs(db, session.viewer), now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function authors(ctx: GetServerSidePropsContext) {
  const {db, session, url} = context()
  if (!session.viewer) return {props: {session, signIn: true}}
  const cursor = url.searchParams.get('cursor')
  try {
    const list = await followingList(db, session.viewer, cursor)
    return {props: {session, list, archive: !!cursor}}
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function bookmarks(ctx: GetServerSidePropsContext) {
  const {db, session, url} = context()
  if (!session.viewer) return {props: {session, signIn: true}}
  const params = url.searchParams
  try {
    const library = await getLibrary(db, params, session.viewer)
    const filters = {list: params.get('list'), kind: params.get('kind'), q: params.get('q')?.trim() || null}
    return {props: {session, library, filters, archive: params.has('cursor'), now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function topicDirectory(ctx: GetServerSidePropsContext, following = false) {
  const {db, session, url} = context()
  if (following && !session.viewer) return {props: {session, signIn: true}}
  const params = new URLSearchParams(url.search)
  if (following) params.set('scope', 'following')
  else params.delete('scope')
  const q = params.get('q')?.trim() || ''
  const archive = params.has('cursor')
  try {
    const list = await topics(db, params, session.viewer)
    return {props: {session, list, q, following, archive, canonical: url.origin + '/topics', now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function timeline(ctx: GetServerSidePropsContext, following = false) {
  const {db, url, session} = context()
  if (following && !session.viewer) return {props: {session, signIn: true}}
  const params = new URLSearchParams(url.search)
  if (following) params.set('scope', 'following')
  if (url.pathname === '/articles') params.set('kind', 'article')
  const topic = String(ctx.params?.topic ?? params.get('topic') ?? '').toLowerCase() || null
  const scope = params.get('scope')
  const filters = {scope, topic, kind: params.get('kind'), q: params.get('q')?.trim() || null}
  const cursor = params.get('cursor')
  try {
    if (url.pathname === '/') {
      const id = params.get('post')
      if (id) return await discussion(ctx, id)
      if (params.get('new') === '1') return redirect('/new')
    }
    if (!following && scope === 'following') return redirect(feedUrl({...filters, cursor}))
    if (url.pathname === '/' && !topic && filters.kind === 'article') return redirect(feedUrl({...filters, cursor}))
    if (topic) {
      if (!/^[a-z0-9-]{1,30}$/.test(topic)) throw new HttpError(404, 'Topic not found.')
      params.set('topic', topic)
      if (!following && (url.searchParams.has('topic') || ctx.params?.topic !== topic))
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
    return {
      props: {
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
      },
    }
  } catch (error) {
    return pageError(ctx, error)
  }
}

function byline(authorId: number) {
  const {
    db,
    session: {viewer},
  } = context()
  return viewer && viewer.id !== authorId ? isFollowing(db, viewer, authorId) : null
}

export async function discussion(ctx: GetServerSidePropsContext, id = String(ctx.params?.id)) {
  const {db, url, session} = context()
  const cursor = url.searchParams.get('cursor')
  try {
    if (!uuid.test(id)) throw new HttpError(404, 'Discussion not found.')
    const focus = url.searchParams.get('comment')
    const data = await thread(db, id, session.viewer, cursor, focus)
    const path = postUrl(id, data.post.title)
    const destination = path + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
    if (path !== url.pathname) return redirect(focus ? path + '?comment=' + encodeURIComponent(focus) : destination)
    const following = await byline(data.post.author.id)
    return {
      props: {
        session,
        data,
        following,
        canonical: url.origin + destination,
        archive: !!cursor || !!focus,
        now: Date.now(),
      },
    }
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function member(ctx: GetServerSidePropsContext) {
  const {db, url, session, github} = context()
  const cursor = url.searchParams.get('cursor')
  const id = Number(ctx.params?.id)
  try {
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== ctx.params?.id)
      throw new HttpError(404, 'Profile not found.')
    const data = await profile(db, id, session.viewer, cursor, github)
    const destination = profileUrl(data.author, cursor)
    if (url.pathname !== profileUrl(data.author)) return redirect(destination)
    const follow = await followStatus(db, session.viewer, id)
    return {props: {session, data, follow, canonical: url.origin + destination, archive: !!cursor, now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function reading(ctx: GetServerSidePropsContext) {
  const {db, articles, session, url, commentsOrigin} = context()
  const id = String(ctx.params?.id)
  try {
    if (!uuid.test(id)) throw new HttpError(404, 'Article not found.')
    const data = await readArticle(db, articles, id, url.origin, commentsOrigin, session.viewer)
    const path = articleUrl(id, data.article.title)
    if (path !== url.pathname) return redirect(path)
    const following = await byline(data.article.author.id)
    return {props: {session, data, following, path, now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}
