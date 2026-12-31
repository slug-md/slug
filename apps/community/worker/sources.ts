import type {D1Database} from '@cloudflare/workers-types'
import type {BlogSource, Viewer} from '../src/model'

export async function listBlogs(db: D1Database, viewer: Viewer) {
  const {results} = await db
    .prepare(
      `
    SELECT repo_id AS repoId, repo, base_url AS baseUrl, synced_at AS syncedAt,
           (SELECT count(*) FROM blog_articles WHERE source_repo_id = repo_id) AS articles
    FROM blog_sources WHERE author_id = ? ORDER BY repo COLLATE NOCASE
  `,
    )
    .bind(viewer.id)
    .all<BlogSource>()
  return results
}
