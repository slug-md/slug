import {ARTICLE_ROUTE_SEGMENT, validCategory} from './constants'
import {MANIFEST_MAX_BYTES} from './manifest'
import {parseIncomingArticleUrl, parsePagesBaseUrl, type ParsedPagesBaseUrl} from './url'

export const COMMUNITY_MANIFEST = 'community.json'
export const COMMUNITY_BODY_MAX_BYTES = 4 * 1024 * 1024
export const COMMUNITY_IMAGE_MAX_BYTES = 8 * 1024 * 1024
export const COMMUNITY_ARTICLES_DIR = 'community/articles'
export const COMMUNITY_MANIFESTS_DIR = 'community/manifests'
export const COMMUNITY_PART_MAX_BYTES = 1024 * 1024
export const COMMUNITY_MAX_PARTS = 16
export const COMMUNITY_MAX_ARTICLES = 32_768

function validHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export function communityArticlePath(hash: string) {
  if (!validHash(hash)) throw new Error('Invalid Community article body hash.')
  return COMMUNITY_ARTICLES_DIR + '/' + hash + '.json'
}

export function communityManifestPartPath(hash: string) {
  if (!validHash(hash)) throw new Error('Invalid Community manifest part hash.')
  return COMMUNITY_MANIFESTS_DIR + '/' + hash + '.json'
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

export interface CommunityManifestIndex extends Omit<CommunityManifest, 'version' | 'articles'> {
  version: 2
  /** Each digest identifies the exact UTF-8 bytes of a JSON array of CommunityArticle records. */
  parts: {hash: string; bytes: number; count: number}[]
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

function parseCommunitySite(value: Record<string, unknown>) {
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

  const site = {
    owner,
    repo,
    baseUrl,
    ...(typeof commentsOrigin === 'string' && {commentsOrigin}),
    ...(category && {category}),
  }
  return {site, base: base.value}
}

// Check the entire snapshot before indexing anything. The caller independently
// verifies the repository and Pages base URL against GitHub.
export function parseCommunityManifest(value: unknown): CommunityManifest {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.articles))
    throw new Error('Expected a version 1 Community manifest.')
  if (value.articles.length > COMMUNITY_MAX_ARTICLES) throw new Error('Too many Community articles.')
  const {site, base} = parseCommunitySite(value)
  const articles = parseArticles(value.articles, base, site.commentsOrigin, new Set())
  return {version: 1, ...site, articles}
}

function parseArticles(
  values: unknown[],
  base: ParsedPagesBaseUrl,
  commentsOrigin: string | undefined,
  seen: Set<string>,
) {
  return values.map((item): CommunityArticle => {
    if (!object(item)) throw new Error('Invalid Community article.')
    const {canonicalUrl, title, description, publishedAt, topic, discussionUrl, bodyHash} = item
    if (!canonical(canonicalUrl, base) || seen.has(canonicalUrl))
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
    if (discussionUrl !== undefined && (!commentsOrigin || !canonical(discussionUrl, base)))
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
}

function serializeRoot(root: CommunityManifest | CommunityManifestIndex) {
  const json = JSON.stringify(root)
  if (new TextEncoder().encode(json).length > MANIFEST_MAX_BYTES)
    throw new Error(`${COMMUNITY_MANIFEST} exceeds the 4 MiB limit`)
  return json
}

export function serializeCommunityManifest(manifest: CommunityManifest) {
  return serializeRoot(parseCommunityManifest(manifest))
}

/** Bound the fan-out before following any part references. All paths are derived locally. */
export function parseCommunityRoot(value: unknown): CommunityManifest | CommunityManifestIndex {
  if (object(value) && value.version === 1) return parseCommunityManifest(value)
  if (
    !object(value) ||
    value.version !== 2 ||
    value.articles !== undefined ||
    !Array.isArray(value.parts) ||
    !value.parts.length ||
    value.parts.length > COMMUNITY_MAX_PARTS
  )
    throw new Error('Invalid Community manifest index.')
  const {site} = parseCommunitySite(value)
  const seen = new Set<string>()
  let total = 0
  const parts = value.parts.map((part: unknown) => {
    if (!object(part) || Object.keys(part).length !== 3) throw new Error('Invalid Community manifest part.')
    const {hash, bytes, count} = part
    if (
      !validHash(hash) ||
      seen.has(hash) ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > COMMUNITY_PART_MAX_BYTES ||
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > bytes
    )
      throw new Error('Invalid Community manifest part.')
    seen.add(hash)
    total += count
    if (total > COMMUNITY_MAX_ARTICLES) throw new Error('Too many Community articles.')
    return {hash, bytes, count}
  })
  return {version: 2, ...site, parts}
}

/** Check each part before requesting the next, retaining only validated fields.
 * The caller verifies the raw byte length and SHA-256 before returning JSON. */
export async function readCommunityParts(
  index: CommunityManifestIndex,
  read: (part: CommunityManifestIndex['parts'][number]) => Promise<unknown>,
): Promise<CommunityManifest> {
  const {site, base} = parseCommunitySite({...index})
  const seen = new Set<string>()
  const articles: CommunityArticle[] = []
  for (const descriptor of index.parts) {
    const part = await read(descriptor)
    if (!Array.isArray(part) || part.length !== descriptor.count)
      throw new Error('Invalid Community manifest part count.')
    articles.push(...parseArticles(part, base, site.commentsOrigin, seen))
  }
  return {version: 1, ...site, articles}
}

/** Keep small snapshots byte-for-byte compatible. Pack from the oldest end so adding
 * a new post at the head leaves existing full parts and their cache keys intact. */
export function serializeCommunityPublication(
  manifest: CommunityManifest,
  hash: (json: string) => string,
  emit?: (file: string, json: string) => void,
): string {
  const snapshot = parseCommunityManifest(manifest)
  const {articles, ...site} = snapshot
  const encoder = new TextEncoder()
  let total = encoder.encode(JSON.stringify({...site, articles: []})).length
  const sizes = articles.map((article, i) => {
    const bytes = encoder.encode(JSON.stringify(article)).length
    total += bytes + (i ? 1 : 0) // comma between entries
    return bytes
  })
  // Some v1 archives contain an article that alone exceeds the new part size.
  if (
    !articles.length ||
    total <= COMMUNITY_PART_MAX_BYTES ||
    sizes.some(bytes => bytes + 2 > COMMUNITY_PART_MAX_BYTES)
  ) {
    if (total > MANIFEST_MAX_BYTES) throw new Error('Community article metadata exceeds the manifest part size.')
    return serializeRoot(snapshot)
  }
  const parts: CommunityManifestIndex['parts'] = []
  let start = articles.length
  while (start > 0) {
    if (parts.length >= COMMUNITY_MAX_PARTS) throw new Error('Too many Community manifest parts.')
    const end = start
    let bytes = 2 // brackets
    while (start > 0) {
      const next = sizes[start - 1]! + (start < end ? 1 : 0)
      if (bytes + next > COMMUNITY_PART_MAX_BYTES) break
      bytes += next
      start--
    }
    const json = JSON.stringify(articles.slice(start, end))
    const digest = hash(json)
    const file = communityManifestPartPath(digest)
    parts.push({hash: digest, bytes, count: end - start})
    emit?.(file, json)
  }
  return serializeRoot(parseCommunityRoot({...site, version: 2, parts: parts.reverse()}))
}
