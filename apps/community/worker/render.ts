import {AsyncLocalStorage} from 'node:async_hooks'
import type {D1Database, R2Bucket} from '@cloudflare/workers-types'
import type {GetServerSidePropsContext} from 'next'
import type {Session} from '../src/api'
import {HttpError, type GitHubProfile} from '../src/model'
import {articleUrl, feedUrl, postUrl, profileUrl} from '../src/urls'
import {feed, thread, uuid} from './forum'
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
  return {props: {session: context().session}}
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

export async function timeline(ctx: GetServerSidePropsContext) {
  const {db, url, session} = context()
  const params = new URLSearchParams(url.search)
  if (url.pathname === '/articles') params.set('kind', 'article')
  const topic = String(ctx.params?.topic ?? params.get('topic') ?? '').toLowerCase() || null
  const filters = {topic, kind: params.get('kind'), q: params.get('q')?.trim() || null}
  const cursor = params.get('cursor')
  try {
    if (url.pathname === '/') {
      const id = params.get('post')
      if (id) return await discussion(ctx, id)
      if (params.get('new') === '1') return redirect('/new')
    }
    if (url.pathname === '/' && !topic && filters.kind === 'article') return redirect(feedUrl({...filters, cursor}))
    if (topic) {
      if (!/^[a-z0-9-]{1,30}$/.test(topic)) throw new HttpError(404, 'Topic not found.')
      params.set('topic', topic)
      if (url.searchParams.has('topic') || ctx.params?.topic !== topic) return redirect(feedUrl({...filters, cursor}))
    }
    const data = await feed(db, params, session.viewer)
    if (topic && !data.items.length && !cursor && !filters.kind && !filters.q)
      throw new HttpError(404, 'Topic not found.')
    const canonical = url.origin + feedUrl({...filters, cursor})
    return {props: {session, data, filters, canonical, archive: !!cursor, now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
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
    return {props: {session, data, canonical: url.origin + destination, archive: !!cursor || !!focus, now: Date.now()}}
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
    return {props: {session, data, canonical: url.origin + destination, archive: !!cursor, now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}

export async function reading(ctx: GetServerSidePropsContext) {
  const {db, articles, session, url, commentsOrigin} = context()
  const id = String(ctx.params?.id)
  try {
    if (!uuid.test(id)) throw new HttpError(404, 'Article not found.')
    const data = await readArticle(db, articles, id, url.origin, commentsOrigin)
    const path = articleUrl(id, data.article.title)
    if (path !== url.pathname) return redirect(path)
    return {props: {session, data, path, now: Date.now()}}
  } catch (error) {
    return pageError(ctx, error)
  }
}
