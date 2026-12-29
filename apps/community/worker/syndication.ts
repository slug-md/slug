import type {D1Database} from '@cloudflare/workers-types'
import {postUrl, topicUrl} from '../src/urls'

const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9'
const pageSize = 1000

// XML 1.0 forbids some control characters even as numeric entities.
function escapeXml(value: string) {
  return value
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function xml(document: string, type = 'application/xml') {
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n' + document + '\n', {
    headers: {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

interface Post {
  id: string
  title: string
}

async function sitemap(db: D1Database, url: URL) {
  // An article can introduce multiple topics, so either collection can be larger.
  const count = await db
    .prepare(
      `
    SELECT max((SELECT count(*) FROM forum_posts),
               (SELECT count(DISTINCT topic) FROM community_topic_entries)) AS n
  `,
    )
    .first<number>('n')
  const pages = Math.max(1, Math.ceil((count ?? 0) / pageSize))
  const page = url.searchParams.get('page')
  if (page === null && pages > 1) {
    // A sitemap index may list up to 50,000 child sitemaps.
    const links = Array.from(
      {length: Math.min(50_000, pages)},
      (_, i) => '<sitemap><loc>' + escapeXml(url.origin + '/sitemap.xml?page=' + (i + 1)) + '</loc></sitemap>',
    )
    return xml('<sitemapindex xmlns="' + sitemapNamespace + '">' + links.join('') + '</sitemapindex>')
  }
  if (page !== null && (!/^[1-9]\d*$/.test(page) || Number(page) > pages))
    return new Response('Sitemap not found.', {status: 404})

  // Articles retain their publisher's canonical URL. Only their topic pages
  // belong in the Community sitemap.
  const offset = (Number(page ?? 1) - 1) * pageSize
  const [posts, topics] = await db.batch([
    db.prepare('SELECT id, title FROM forum_posts ORDER BY created_at, id LIMIT ? OFFSET ?').bind(pageSize, offset),
    db
      .prepare('SELECT DISTINCT topic FROM community_topic_entries ORDER BY topic LIMIT ? OFFSET ?')
      .bind(pageSize, offset),
  ])
  const paths = [
    ...(offset ? [] : ['/', '/topics']),
    ...(posts.results as Post[]).map(post => postUrl(post.id, post.title)),
    ...(topics.results as {topic: string}[]).map(({topic}) => topicUrl(topic)),
  ]
  const links = paths.map(path => '<url><loc>' + escapeXml(url.origin + path) + '</loc></url>')
  return xml('<urlset xmlns="' + sitemapNamespace + '">' + links.join('') + '</urlset>')
}

async function atom(db: D1Database, origin: string) {
  const {results} = await db
    .prepare(
      `
    SELECT id, title, author_login, created_at, coalesce(edited_at, created_at) AS updated_at, substr(body, 1, 400) AS summary
    FROM forum_posts ORDER BY created_at DESC, id DESC LIMIT 20
  `,
    )
    .all<Post & {author_login: string; created_at: number; updated_at: number; summary: string}>()
  const entries = results.map(post => {
    const date = new Date(post.created_at).toISOString()
    return `<entry>
  <id>urn:uuid:${escapeXml(post.id)}</id>
  <title>${escapeXml(post.title)}</title>
  <link rel="alternate" href="${escapeXml(origin + postUrl(post.id, post.title))}"/>
  <author><name>${escapeXml(post.author_login)}</name></author>
  <published>${date}</published>
  <updated>${new Date(post.updated_at).toISOString()}</updated>
  <summary type="text">${escapeXml(post.summary)}</summary>
</entry>`
  })
  return xml(
    `<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${escapeXml(origin)}/feed.xml</id>
  <title>Slug Community</title>
  <author><name>Slug Community</name></author>
  <link rel="self" href="${escapeXml(origin)}/feed.xml"/>
  <link rel="alternate" href="${escapeXml(origin)}/"/>
  <updated>${new Date(results.length ? Math.max(...results.map(post => post.updated_at)) : Date.now()).toISOString()}</updated>
  ${entries.join('\n')}
</feed>`,
    'application/atom+xml',
  )
}

export async function syndication(db: D1Database, url: URL): Promise<Response> {
  return url.pathname === '/feed.xml' ? atom(db, url.origin) : sitemap(db, url)
}
