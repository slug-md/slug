import type {D1Database} from '@cloudflare/workers-types'
import {HttpError, type TopicInfo, type TopicList, type TopicSummary, type Viewer} from '../src/model'

const validTopic = /^[a-z0-9-]{1,30}$/

export function articleTopicsSql(id: 'p.id' | 'a.id') {
  return `(SELECT json_group_array(topic) FROM (
    SELECT topic FROM blog_article_topics WHERE article_id = ${id} ORDER BY position
  ))`
}

function cursor(raw: string) {
  const [count, topic, ...rest] = raw.split(':')
  if (
    !/^(0|[1-9]\d*)$/.test(count) ||
    !Number.isSafeInteger(Number(count)) ||
    !topic ||
    !validTopic.test(topic) ||
    rest.length
  )
    throw new HttpError(400, 'Invalid page cursor.')
  return [Number(count), topic]
}

type TopicRow = Omit<TopicSummary, 'following'> & {following: number}

function summary({topic, count, latest, following}: TopicRow): TopicSummary {
  return {topic, count, latest, following: !!following}
}

export async function topics(
  db: D1Database,
  params: URLSearchParams,
  viewer: Viewer | null,
  limit = 20,
): Promise<TopicList> {
  const scope = params.get('scope')
  if (scope !== null && scope !== 'following') throw new HttpError(400, 'Unknown topic scope.')
  if (scope && !viewer) throw new HttpError(401, 'Sign in to see the topics you follow.')
  const q = params.get('q')?.trim().replace(/^#/, '').toLowerCase() ?? ''
  if (q.length > 100 || q.includes('\0')) throw new HttpError(400, 'Use up to 100 characters for search.')
  const after = params.get('cursor')
  const [count, topic] = after === null ? [null, null] : cursor(after)

  // A null date seeds every private subscription, so even an empty topic
  // stays manageable without adding to its post count or appearing publicly.
  const mine = 'SELECT topic FROM topic_follows WHERE follower_id = ?1'
  const activity = scope
    ? `
    WHERE topic IN (${mine})
    UNION ALL SELECT topic, NULL FROM topic_follows WHERE follower_id = ?1`
    : ''
  const query = db.prepare(`
    WITH directory AS (
      SELECT topic, count(created_at) AS n, max(created_at) AS latest
      FROM (SELECT topic, created_at FROM community_topic_entries ${activity})
      WHERE instr(topic, ?2) > 0 GROUP BY topic
    ), page AS (
      SELECT topic, n, latest FROM directory
      WHERE ?3 IS NULL OR n < ?3 OR (n = ?3 AND topic > ?4)
      ORDER BY n DESC, topic LIMIT ?5
    )
    SELECT total, topic, n AS count, latest, topic IN (${mine}) AS following
    FROM (SELECT count(*) AS total FROM directory) LEFT JOIN page ON true
    ORDER BY n DESC, topic
  `)
  const {results} = await query.bind(viewer?.id ?? null, q, count, topic, limit + 1).all<TopicRow & {total: number}>()
  // The left join preserves the total when a cursor points past the last row.
  const items = results[0].topic ? results.slice(0, limit).map(summary) : []
  const last = items[limit - 1]
  return {items, total: results[0].total, next: results.length > limit ? `${last.count}:${last.topic}` : null}
}

export async function topicInfo(db: D1Database, topic: string, viewer: Viewer | null): Promise<TopicInfo> {
  if (!validTopic.test(topic)) throw new HttpError(404, 'Topic not found.')
  const info = db.prepare(`
    SELECT ?1 AS topic, count(*) AS count, max(created_at) AS latest,
           EXISTS (SELECT 1 FROM topic_follows WHERE follower_id = ?2 AND topic = ?1) AS following
    FROM community_topic_entries WHERE topic = ?1
  `)
  const recent = db.prepare(`
    WITH ranked AS (
      SELECT author_id, author_login, created_at,
             row_number() OVER (PARTITION BY author_id ORDER BY created_at DESC, id DESC, kind DESC) AS rank
      FROM community_topic_entries WHERE topic = ?
    )
    SELECT r.author_id AS id, coalesce(g.author_login, r.author_login) AS login, g.avatar_url
    FROM ranked r LEFT JOIN github_profiles g ON g.author_id = r.author_id
    WHERE r.rank = 1 ORDER BY r.created_at DESC, r.author_id LIMIT 5
  `)
  const [details, authors] = await db.batch([info.bind(topic, viewer?.id ?? null), recent.bind(topic)])
  const row = details.results[0] as TopicRow
  if (!row.count) throw new HttpError(404, 'Topic not found.')
  const rows = authors.results as {id: number; login: string; avatar_url: string | null}[]
  return {
    ...summary(row),
    authors: rows.map(({id, login, avatar_url}) => ({id, login, ...(avatar_url && {avatarUrl: avatar_url})})),
  }
}

export async function setTopicFollowing(db: D1Database, viewer: Viewer, data: Record<string, unknown>) {
  const {topic, following} = data
  if (
    Object.keys(data).some(key => key !== 'topic' && key !== 'following') ||
    typeof topic !== 'string' ||
    !validTopic.test(topic) ||
    typeof following !== 'boolean'
  )
    throw new HttpError(400, 'Provide a topic and a follow state.')
  if (following) {
    const available = 'EXISTS (SELECT 1 FROM community_topic_entries WHERE topic = ?1)'
    const insert = db.prepare(`
      INSERT INTO topic_follows (follower_id, topic, followed_at)
      SELECT ?2, ?1, ?3 WHERE ${available} ON CONFLICT DO NOTHING
    `)
    // Distinguish an idempotent retry from a missing topic in the same transaction.
    const [, check] = await db.batch([
      insert.bind(topic, viewer.id, Date.now()),
      db.prepare('SELECT 1 WHERE ' + available).bind(topic),
    ])
    if (!check.results.length) throw new HttpError(404, 'Topic not found.')
  } else {
    await db.prepare('DELETE FROM topic_follows WHERE follower_id = ? AND topic = ?').bind(viewer.id, topic).run()
  }
  return {following}
}
