import {DEFAULT_CATEGORY} from './constants'
import {parseArticleMetadata, type ArticleMetadata} from './frame'

export const COMMENTS_MANIFEST = 'comments.json'
export const MANIFEST_MAX_BYTES = 4 * 1024 * 1024

interface PublishedArticle {
  decodedPath: string
  comments: boolean
  title: string
  description: string
}

export function serializeCommentsManifest(articles: PublishedArticle[], category = DEFAULT_CATEGORY): string {
  const entries = articles.filter(a => a.comments).map(a => [a.decodedPath, parseArticleMetadata(a)])
  const json = JSON.stringify({version: 1, category, articles: Object.fromEntries(entries)})
  if (new TextEncoder().encode(json).length > MANIFEST_MAX_BYTES) {
    throw new Error(`${COMMENTS_MANIFEST} exceeds the 4 MiB limit`)
  }
  return json
}

// The caller supplies the verified Pages path and resolved GitHub category.
export function publishedArticle(value: unknown, path: string, category: string): ArticleMetadata | undefined {
  if (!value || typeof value !== 'object') return
  const manifest = value as Record<string, unknown>
  if (manifest.version !== 1 || manifest.category !== category) return
  const articles = manifest.articles
  if (!articles || typeof articles !== 'object' || Array.isArray(articles)) return
  if (!Object.prototype.hasOwnProperty.call(articles, path)) return
  return parseArticleMetadata((articles as Record<string, unknown>)[path])
}
