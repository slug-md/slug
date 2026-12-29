import {ARTICLE_ROUTE_SEGMENT, validCategory} from './constants'
import {MANIFEST_MAX_BYTES} from './manifest'
import {parseIncomingArticleUrl, parsePagesBaseUrl, type ParsedPagesBaseUrl} from './url'

export const COMMUNITY_MANIFEST = 'community.json'
export const COMMUNITY_BODY_MAX_BYTES = 4 * 1024 * 1024
export const COMMUNITY_IMAGE_MAX_BYTES = 8 * 1024 * 1024
export const COMMUNITY_ARTICLES_DIR = 'community/articles'

function validHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export function communityArticlePath(hash: string) {
  if (!validHash(hash)) throw new Error('Invalid Community article body hash.')
  return COMMUNITY_ARTICLES_DIR + '/' + hash + '.json'
}

const topicSlug = /^[a-z0-9-]{1,30}$/i

/** Preserve tag order and spelling in the article body, but index each eligible topic once. */
export function communityTopics(tags: readonly string[]): string[] {
  return [...new Set(tags.filter(tag => topicSlug.test(tag)).map(tag => tag.toLowerCase()))]
}

export interface CommunityArticle {
  canonicalUrl: string
  title: string
  description: string
  publishedAt: string
  topics: string[]
  /** SHA-256 of the exact UTF-8 body file. */
  bodyHash: string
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

export interface CommunityBody {
  version: 1
  canonicalUrl: string
  html: string
  lang: string
  tags: string[]
  readingTime: number
  toc: {id: string; text: string; depth: 2 | 3 | 4}[]
  modifiedAt: string
  translations?: {lang: string; label: string; canonicalUrl: string}[]
  images?: CommunityImage[]
}

export interface CommunityImage {
  url: string
  hash: string
}

export function isCommunityImagePath(path: string) {
  return /\.(?:png|jpe?g|webp|gif|avif)$/i.test(path)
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

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !value.includes('\0')
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function language(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value)) return false
  try {
    return Intl.getCanonicalLocales(value).length === 1
  } catch {
    return false
  }
}

function canonical(url: unknown, baseUrl: ParsedPagesBaseUrl): url is string {
  if (typeof url !== 'string') return false
  const parsed = parseIncomingArticleUrl(url, baseUrl)
  return parsed.ok && parsed.value.canonicalUrl === url
}

/** Validate the wire format only. The reader must still verify the manifest URL and sanitize the HTML. */
export function parseCommunityBody(value: unknown): CommunityBody {
  if (!object(value) || value.version !== 1 || typeof value.canonicalUrl !== 'string')
    throw new Error('Expected a version 1 Community article body.')
  const {canonicalUrl, html, lang, tags, readingTime, toc, modifiedAt, translations, images} = value
  const base = parsePagesBaseUrl(canonicalUrl.slice(0, canonicalUrl.lastIndexOf('/' + ARTICLE_ROUTE_SEGMENT + '/')))
  if (
    !base.ok ||
    !canonical(canonicalUrl, base.value) ||
    !nonempty(html) ||
    !language(lang) ||
    !Array.isArray(tags) ||
    !tags.every(nonempty) ||
    typeof readingTime !== 'number' ||
    !Number.isSafeInteger(readingTime) ||
    readingTime < 1 ||
    !Array.isArray(toc) ||
    !timestamp(modifiedAt)
  )
    throw new Error('Invalid Community article body.')

  const headings = toc.map((heading: unknown): CommunityBody['toc'][number] => {
    if (!object(heading)) throw new Error('Invalid Community article heading.')
    const {id, text, depth} = heading
    if (!nonempty(id) || !nonempty(text) || (depth !== 2 && depth !== 3 && depth !== 4))
      throw new Error('Invalid Community article heading.')
    return {id, text, depth}
  })
  const body: CommunityBody = {version: 1, canonicalUrl, html, lang, tags, readingTime, toc: headings, modifiedAt}
  if (translations !== undefined) {
    if (!Array.isArray(translations)) throw new Error('Invalid Community translations.')
    body.translations = translations.map((item: unknown) => {
      if (!object(item) || !language(item.lang) || !nonempty(item.label) || !canonical(item.canonicalUrl, base.value))
        throw new Error('Invalid Community translation.')
      return {lang: item.lang, label: item.label, canonicalUrl: item.canonicalUrl}
    })
  }
  if (images !== undefined) {
    if (!Array.isArray(images)) throw new Error('Invalid Community article images.')
    const seen = new Set<string>()
    body.images = images.map((item: unknown) => {
      if (!object(item) || typeof item.url !== 'string' || !validHash(item.hash))
        throw new Error('Invalid Community image metadata.')
      const {url, hash} = item
      const image = parsePagesBaseUrl(url)
      if (
        !image.ok ||
        image.value.baseUrl !== url ||
        !(url.startsWith(base.value.baseUrl + '/assets/') || url.startsWith(base.value.baseUrl + '/__slug_assets/')) ||
        !isCommunityImagePath(url) ||
        seen.has(url)
      )
        throw new Error('Expected unique, canonical image URLs under the published asset directories.')
      seen.add(url)
      return {url, hash}
    })
  }
  return body
}

export function serializeCommunityBody(body: CommunityBody) {
  const json = JSON.stringify(parseCommunityBody(body))
  if (new TextEncoder().encode(json).length > COMMUNITY_BODY_MAX_BYTES)
    throw new Error('Community article body exceeds the 4 MiB limit for ' + body.canonicalUrl)
  return json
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

  const seen = new Set<string>()
  const articles = value.articles.map((item: unknown): CommunityArticle => {
    if (!object(item)) throw new Error('Invalid Community article.')
    const {canonicalUrl, title, description, publishedAt, topic, discussionUrl, bodyHash} = item
    if (!canonical(canonicalUrl, base.value) || seen.has(canonicalUrl))
      throw new Error('Expected unique canonical article URLs on the published site.')
    seen.add(canonicalUrl)
    if (!nonempty(title) || typeof description !== 'string' || description.includes('\0') || !timestamp(publishedAt))
      throw new Error('Invalid Community article metadata.')
    // Existing version 1 sites can still supply a single topic until their next build.
    if (topic !== undefined && item.topics !== undefined) throw new Error('Ambiguous article topics.')
    const topics = item.topics === undefined ? (topic === undefined ? [] : [topic]) : item.topics
    if (
      !Array.isArray(topics) ||
      !topics.every(tag => typeof tag === 'string' && topicSlug.test(tag) && tag === tag.toLowerCase()) ||
      new Set(topics).size !== topics.length
    )
      throw new Error('Expected unique, lowercase article topics.')
    if (discussionUrl !== undefined && (!commentsOrigin || !canonical(discussionUrl, base.value)))
      throw new Error('Invalid Comments article identity.')
    if (!validHash(bodyHash)) throw new Error('Invalid Community article body hash.')
    return {
      canonicalUrl,
      title,
      description,
      publishedAt,
      topics,
      ...(discussionUrl && {discussionUrl}),
      bodyHash,
    }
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
