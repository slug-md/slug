import {validCategory} from './constants'
import {MANIFEST_MAX_BYTES} from './manifest'
import {parseIncomingArticleUrl, parsePagesBaseUrl} from './url'

export const COMMUNITY_MANIFEST = 'community.json'

export interface CommunityArticle {
  canonicalUrl: string
  title: string
  description: string
  publishedAt: string
  topic?: string
  /** The original post identity used by Comments, including for a shared translation thread. */
  discussionUrl?: string
}

export interface CommunityManifest {
  version: 1
  owner: string
  repo: string
  baseUrl: string
  commentsOrigin?: string
  category?: string
  articles: CommunityArticle[]
}

export function validCommunityOwner(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 39 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value)
}

export function validCommunityRepo(value: unknown): value is string {
  return typeof value === 'string' && value !== '.' && value !== '..' && /^[a-z0-9_.-]{1,100}$/i.test(value)
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Check the entire snapshot before indexing anything. The caller independently
// verifies the repository and Pages base URL against GitHub.
export function parseCommunityManifest(value: unknown): CommunityManifest {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.articles))
    throw new Error('Expected a version 1 Community manifest.')
  const {owner, repo, baseUrl, commentsOrigin, category} = value
  if (!validCommunityOwner(owner) || !validCommunityRepo(repo) || typeof baseUrl !== 'string')
    throw new Error('Invalid Community repository.')
  const base = parsePagesBaseUrl(baseUrl)
  if (!base.ok || base.value.baseUrl !== baseUrl) throw new Error('Invalid Community site URL.')
  if (commentsOrigin !== undefined) {
    const origin = typeof commentsOrigin === 'string' && parsePagesBaseUrl(commentsOrigin)
    if (!origin || !origin.ok || origin.value.origin !== commentsOrigin) throw new Error('Invalid Comments origin.')
  }
  if (category !== undefined && (typeof category !== 'string' || !validCategory(category)))
    throw new Error('Invalid discussion category.')

  const canonical = (url: unknown): url is string => {
    if (typeof url !== 'string') return false
    const parsed = parseIncomingArticleUrl(url, base.value)
    return parsed.ok && parsed.value.canonicalUrl === url
  }
  const seen = new Set<string>()
  const articles = value.articles.map((item: unknown): CommunityArticle => {
    if (!object(item)) throw new Error('Invalid Community article.')
    const {canonicalUrl, title, description, publishedAt, topic, discussionUrl} = item
    if (!canonical(canonicalUrl) || seen.has(canonicalUrl))
      throw new Error('Expected unique canonical article URLs on the published site.')
    seen.add(canonicalUrl)
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      title.includes('\0') ||
      typeof description !== 'string' ||
      description.includes('\0') ||
      typeof publishedAt !== 'string' ||
      !Number.isFinite(Date.parse(publishedAt)) ||
      new Date(publishedAt).toISOString() !== publishedAt
    )
      throw new Error('Invalid Community article metadata.')
    if (topic !== undefined && (typeof topic !== 'string' || !/^[a-z0-9-]{1,30}$/.test(topic)))
      throw new Error('Invalid article topic.')
    if (discussionUrl !== undefined && (!commentsOrigin || !canonical(discussionUrl)))
      throw new Error('Invalid Comments article identity.')
    return {canonicalUrl, title, description, publishedAt, ...(topic && {topic}), ...(discussionUrl && {discussionUrl})}
  })
  return {
    version: 1,
    owner,
    repo,
    baseUrl,
    ...(typeof commentsOrigin === 'string' && {commentsOrigin}),
    ...(category && {category}),
    articles,
  }
}

export function serializeCommunityManifest(manifest: CommunityManifest) {
  const json = JSON.stringify(parseCommunityManifest(manifest))
  if (new TextEncoder().encode(json).length > MANIFEST_MAX_BYTES)
    throw new Error(`${COMMUNITY_MANIFEST} exceeds the 4 MiB limit`)
  return json
}
