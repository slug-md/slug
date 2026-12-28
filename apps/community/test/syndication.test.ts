import {migrate} from './database'
import type {D1Database} from '@cloudflare/workers-types'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {postUrl, topicUrl} from '../src/urls'
import {syndication} from '../worker/syndication'

let db: D1Database
let dispose: () => Promise<void>
const origin = 'https://community.example'
const get = (path: string) => syndication(db, new URL(path, origin))

beforeAll(async () => {
  const proxy = await getPlatformProxy<{DB: D1Database}>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  db = proxy.env.DB
  dispose = proxy.dispose
  await migrate(db)
})

afterAll(async () => {
  await dispose?.()
})

beforeEach(async () => {
  await db.batch([db.prepare('DELETE FROM forum_posts'), db.prepare('DELETE FROM blog_articles')])
})

it('publishes all topic pages and native discussions without indexing publisher or private URLs', async () => {
  const id = crypto.randomUUID()
  const title = '100% <open> & "ready" 🌱'
  await db.batch([
    db
      .prepare(
        `INSERT INTO forum_posts (id, title, body, author_id, author_login, topic, created_at)
      VALUES (?, ?, ?, 17, 'a&b', 'garden', 1000)`,
      )
      .bind(id, title, '</summary>\u0002<script>evil</script> 🐌'),
    db
      .prepare(
        `INSERT INTO blog_articles (id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
      VALUES (?, 42, 'https://blog.example/article', 18, 'blogger', 'External', 'External', 'external', 2000)`,
      )
      .bind(crypto.randomUUID()),
  ])
  const map = await get('/sitemap.xml?private=ignore')
  expect(map.headers.get('Content-Type')).toContain('application/xml')
  const xml = await map.text()
  const canonical = origin + postUrl(id, title)
  expect(xml).toContain('<loc>' + origin + '/</loc>')
  expect(xml).toContain('<loc>' + origin + topicUrl('garden') + '</loc>')
  expect(xml).toContain('<loc>' + canonical + '</loc>')
  expect(xml).toContain('<loc>' + origin + '/topics</loc>')
  expect(xml).toContain('<loc>' + origin + topicUrl('external') + '</loc>')
  expect(xml).not.toMatch(/blog\.example|private|\/articles\/|\/following|\/new/i)

  const atom = await get('/feed.xml?private=ignore')
  expect(atom.headers.get('Content-Type')).toContain('application/atom+xml')
  const feed = await atom.text()
  expect(feed).toContain('<id>urn:uuid:' + id + '</id>')
  expect(feed).toContain('href="' + canonical + '"')
  expect(feed).toContain('<title>100% &lt;open&gt; &amp; &quot;ready&quot; 🌱</title>')
  expect(feed).toContain('<name>a&amp;b</name>')
  expect(feed).toContain('&lt;/summary&gt;\ufffd&lt;script&gt;evil&lt;/script&gt; 🐌')
  expect(feed).toContain('<updated>1970-01-01T00:00:01.000Z</updated>')
  expect(feed).not.toMatch(/external|blog\.example|private|<script>/i)

  await db.prepare('UPDATE forum_posts SET edited_at = 2000').run()
  const edited = await (await get('/feed.xml')).text()
  expect(edited).toContain('<published>1970-01-01T00:00:01.000Z</published>')
  expect(edited.match(/<updated>1970-01-01T00:00:02.000Z<\/updated>/g)).toHaveLength(2)

  await db.prepare('DELETE FROM forum_posts').run()
  expect(await (await get('/feed.xml')).text()).not.toContain('<entry>')
  expect(await (await get('/sitemap.xml')).text()).not.toContain('garden')
})

it('bounds feed entries and lists older discussions through sitemap pages', async () => {
  await db
    .prepare(
      `
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 1001)
    INSERT INTO forum_posts(id, title, body, author_id, author_login, topic, created_at)
    SELECT printf('ac120f3e-43ca-446d-964c-%012d',i), 'Post ' || i, 'Body', 1, 'writer', 'garden', i FROM n
  `,
    )
    .run()
  const feed = await (await get('/feed.xml')).text()
  expect(feed.match(/<title>Post \d+<\/title>/g)).toEqual(
    Array.from({length: 20}, (_, i) => '<title>Post ' + (1001 - i) + '</title>'),
  )
  const index = await (await get('/sitemap.xml')).text()
  expect(index).toContain('<sitemapindex')
  expect(index).toContain(origin + '/sitemap.xml?page=2')
  const first = await (await get('/sitemap.xml?page=1')).text()
  const second = await (await get('/sitemap.xml?page=2')).text()
  expect(first.match(/<url>/g)).toHaveLength(1003)
  expect(second.match(/<url>/g)).toHaveLength(1)
  expect(second).toContain('ac120f3e-43ca-446d-964c-000000001001')
  for (const page of ['0', '3', 'foo', '1.5']) expect((await get('/sitemap.xml?page=' + page)).status).toBe(404)
})

it('includes later topic pages even when there are no native discussions', async () => {
  await db
    .prepare(
      `
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 1001)
    INSERT INTO blog_articles (id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    SELECT printf('ac120f3e-43ca-446d-964c-%012d',i), 27, 'https://blog.example/' || i, 1, 'writer', 'Post', 'Body',
      printf('topic-%04d', i), i FROM n
  `,
    )
    .run()
  expect(await (await get('/sitemap.xml')).text()).toContain('sitemap.xml?page=2')
  const last = await (await get('/sitemap.xml?page=2')).text()
  expect(last).toContain('/topics/topic-1001</loc>')
  expect(last.match(/<url>/g)).toHaveLength(1)
})
