import type {D1Database, R2Bucket} from '@cloudflare/workers-types'
import type {CommunityBody} from '@slug/contract'
import {HttpError, type Article, type Viewer} from '../src/model'
import {articleTopicsSql} from './topics'

export interface Reading {
  article: Article
  body: CommunityBody
  inline: boolean
}

export async function readArticle(
  db: D1Database,
  bucket: R2Bucket | undefined,
  id: string,
  origin: string,
  commentsOrigin?: string,
  viewer?: Viewer | null,
): Promise<Reading> {
  const row = await db
    .prepare(
      `
    SELECT a.title,a.author_id,a.author_login,p.avatar_url,a.excerpt,a.topic,a.created_at,
           a.canonical_url,a.body_key,a.thread_url,
           ${articleTopicsSql('a.id')} AS topics,
           EXISTS (SELECT 1 FROM bookmarks WHERE user_id = ? AND kind = 'article' AND entry_id = a.id) AS bookmarked
    FROM blog_articles a LEFT JOIN github_profiles p ON p.author_id=a.author_id
    WHERE a.id=? AND a.body_key IS NOT NULL
  `,
    )
    .bind(viewer?.id ?? null, id)
    .first<{
      title: string
      author_id: number
      author_login: string
      avatar_url: string | null
      excerpt: string
      topic: string | null
      topics: string
      bookmarked: number
      created_at: number
      canonical_url: string
      body_key: string
      thread_url: string | null
    }>()
  if (!row) throw new HttpError(404, 'Article not found.')
  const article: Article = {
    id,
    kind: 'article',
    readable: true,
    ...(row.bookmarked && {bookmarked: true}),
    title: row.title,
    topic: row.topic,
    topics: JSON.parse(row.topics) as string[],
    excerpt: row.excerpt,
    createdAt: row.created_at,
    author: {id: row.author_id, login: row.author_login, ...(row.avatar_url && {avatarUrl: row.avatar_url})},
    canonicalUrl: row.canonical_url,
    ...(row.thread_url && {threadUrl: row.thread_url}),
  }
  // D1 is the access check. Never look up a key supplied in a request.
  const object = await bucket?.get(row.body_key)
  if (!object) throw new HttpError(503, 'The article is temporarily unavailable.')
  const body = await object.json<CommunityBody>()
  if (body.canonicalUrl !== article.canonicalUrl) throw new HttpError(503, 'The article is temporarily unavailable.')
  // Image integrity metadata is only used by the server-side media route.
  delete body.images
  const service = article.threadUrl && new URL(article.threadUrl).origin
  return {article, body, inline: !!service && (service === origin || service === commentsOrigin)}
}
