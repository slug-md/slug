import {DEFAULT_CATEGORY, validCategory} from '@slug/contract'
import type {D1Database} from '@cloudflare/workers-types'

export interface Env {
  DB: D1Database
  ASSETS: {fetch(request: Request): Promise<Response>}
  GITHUB_APP_ID: string
  GITHUB_PRIVATE_KEY: string
  GITHUB_CLIENT_ID: string
  GITHUB_CLIENT_SECRET: string
  SESSION_KEY: string
  COMMUNITY_ORIGIN?: string
  DEMO_DISCUSSION_KEY?: string
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
export function requireSameOrigin(request: Request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) throw new HttpError(403, 'Invalid request origin.')
}
export function threadParams(url: URL) {
  const owner = url.searchParams.get('owner') ?? ''
  const repo = url.searchParams.get('repo') ?? ''
  const article = url.searchParams.get('article') ?? ''
  if (
    !/^[\w-]{1,100}$/.test(owner) ||
    !/^[\w.-]{1,100}$/.test(repo) ||
    !article.startsWith('https://') ||
    article.length > 4096
  )
    throw new HttpError(400, 'Invalid article or repository.')
  const category = url.searchParams.get('category') ?? DEFAULT_CATEGORY
  if (!validCategory(category)) throw new HttpError(400, 'Invalid discussion category slug.')
  return {owner, repo, article, category}
}
