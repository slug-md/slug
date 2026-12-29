import type {D1Database} from '@cloudflare/workers-types'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {feed, thread} from '../worker/forum'
import {githubAvatarUrl, profile, saveProfile, syncGithubProfile} from '../worker/profiles'
import {migrate} from './database'

let db: D1Database
let dispose: () => Promise<void>
const author = {id: 101, login: 'writer'}
const reader = {id: 102, login: 'reader'}
const defaults = {
  name: 'Alex Writer',
  bio: 'Plain **text** <em>only</em>',
  website: 'https://blog.example/',
  avatarUrl: 'https://avatars.githubusercontent.com/u/101?v=4',
}
const github = {...defaults, observedAt: 100}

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
  await db.batch([
    db.prepare('DELETE FROM github_profiles'),
    db.prepare('DELETE FROM forum_profiles'),
    db.prepare('DELETE FROM forum_posts'),
    db.prepare('DELETE FROM blog_articles'),
  ])
})

const read = (after: string | null = null) => profile(db, author.id, null, after)

it('only shows a new account to its owner until they contribute or save a profile', async () => {
  const empty = {
    author,
    name: null,
    avatarUrl: null,
    useGitHub: true,
    bio: '',
    website: null,
    postCount: 0,
    commentCount: 0,
    articleCount: 0,
    items: [],
    next: null,
  }
  expect(await profile(db, author.id, author, null)).toEqual(empty)
  await expect(read()).rejects.toMatchObject({status: 404})
  await expect(profile(db, author.id, {...reader, login: author.login}, null)).rejects.toMatchObject({status: 404})

  const fields = {bio: 'Plain **text**', website: 'https://blog.example/', useGitHub: false}
  expect(await saveProfile(db, author, {bio: ' Plain **text** ', website: ' https://BLOG.example '})).toEqual(fields)
  expect(await read()).toEqual({...empty, ...fields})
  const renamed = {...author, login: 'renamed'}
  expect((await profile(db, author.id, renamed, null)).author).toEqual(renamed)
  await saveProfile(db, renamed, {bio: ' ', website: ''})
  expect(await read()).toEqual({...empty, author: renamed, useGitHub: false})
})

it('shows article-only authors and preserves the original article and optional thread URLs', async () => {
  const article = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, created_at, thread_url)
    VALUES (?, 27, ?, 101, 'writer', 'Title', 'Excerpt', ?, ?)
  `)
  const canonicalUrl = 'https://blog.example/posts/100%25'
  const threadUrl =
    'https://comments.example/thread/?owner=writer&repo=blog&article=' + encodeURIComponent(canonicalUrl)
  const latest = crypto.randomUUID()
  const older = crypto.randomUUID()
  await db.batch([
    article.bind(latest, canonicalUrl, 42, threadUrl),
    article.bind(older, 'https://blog.example/posts/old', -1, null),
  ])
  const common = {kind: 'article', title: 'Title', excerpt: 'Excerpt'}
  const result = await read()
  expect(result).toMatchObject({author, articleCount: 2, postCount: 0, commentCount: 0, next: null})
  expect(result.items).toEqual([
    {...common, id: latest, canonicalUrl, threadUrl, createdAt: 42},
    {...common, id: older, canonicalUrl: 'https://blog.example/posts/old', createdAt: -1},
  ])
  expect((await read('42:' + latest + ':article')).items).toEqual(result.items.slice(1))
  expect((await read('-1:' + older + ':article')).items).toEqual([])
  await db.prepare('DELETE FROM blog_articles WHERE source_repo_id = 27').run()
  await expect(read()).rejects.toMatchObject({status: 404})
})

it('previews GitHub defaults only for the owner and keeps synced accounts private until participation', async () => {
  const preview = await profile(db, author.id, author, null, github)
  expect(preview).toMatchObject({author, ...defaults, useGitHub: true})
  expect(preview).not.toHaveProperty('observedAt')
  expect((await profile(db, author.id, author, null)).name).toBeNull()
  await syncGithubProfile(db, author, github)
  await expect(read()).rejects.toMatchObject({status: 404})
  await expect(profile(db, author.id, reader, null, github)).rejects.toMatchObject({status: 404})
  await saveProfile(db, author, {bio: 'Hello'})
  expect(await read()).toMatchObject({...defaults, bio: 'Hello', website: null, useGitHub: false})
  const fresh = {...github, observedAt: 102, bio: 'Updated'}
  expect(await saveProfile(db, author, {useGitHub: true}, fresh)).toEqual({
    bio: 'Updated',
    website: github.website,
    useGitHub: true,
  })
  await expect(read()).rejects.toMatchObject({status: 404})
})

it('uses the newest verified snapshot for contributors and preserves blank overrides until reset', async () => {
  const post = db.prepare(`
    INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at) VALUES (?, 101, 'old', 'Title', 'Body', 1)
  `)
  await post.bind(crypto.randomUUID()).run()
  await syncGithubProfile(db, author, github)
  const visitor = {...github, name: 'Visitor', observedAt: 500}
  expect(await profile(db, author.id, reader, null, visitor)).toMatchObject({author, ...defaults, useGitHub: true})

  await saveProfile(db, author, {bio: '', website: ''})
  const renamed = {...author, login: 'renamed'}
  const fresh = {...github, bio: 'New bio', name: 'Alex', website: 'https://new.example/', observedAt: 200}
  await syncGithubProfile(db, renamed, fresh)
  await syncGithubProfile(db, author, github)
  await syncGithubProfile(db, author, {...github, observedAt: fresh.observedAt})
  expect(await read()).toMatchObject({author: renamed, name: 'Alex', bio: '', website: null, useGitHub: false})
  const reset = {bio: fresh.bio, website: fresh.website, useGitHub: true}
  expect(await saveProfile(db, author, {useGitHub: true}, github)).toEqual(reset)
  expect(await read()).toMatchObject({author: renamed, ...reset})
  expect(await profile(db, author.id, author, null, github)).toMatchObject({author: renamed, ...reset})
})

it('shows the cached avatar alongside discussions and replies without exposing profile fields', async () => {
  const id = crypto.randomUUID()
  await db.batch([
    db
      .prepare(
        "INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at) VALUES (?, 101, 'writer', 'Title', 'Body', 1)",
      )
      .bind(id),
    db
      .prepare(
        "INSERT INTO forum_comments(id, post_id, author_id, author_login, body, created_at) VALUES (?, ?, 101, 'writer', 'Reply', 2)",
      )
      .bind(crypto.randomUUID(), id),
  ])
  await syncGithubProfile(db, author, github)
  const expected = {...author, avatarUrl: github.avatarUrl}
  const page = await feed(db, new URLSearchParams(), null)
  const conversation = await thread(db, id, null, null)
  expect(page.items[0].author).toEqual(expected)
  expect(conversation.post.author).toEqual(expected)
  expect(conversation.comments[0].author).toEqual(expected)
})

it('validates GitHub defaults during previews and syncs, dropping unsafe fields and extra properties', async () => {
  const bad = {
    name: 'invalid\0name',
    bio: 'b'.repeat(281),
    website: 'https://user:pass@example.com',
    avatarUrl: 'https://avatars.githubusercontent.com.evil.example/avatar',
    observedAt: 100,
    id: reader.id,
    login: reader.login,
    email: 'private@example.com',
  }
  const empty = {author, name: null, avatarUrl: null, bio: '', website: null, useGitHub: true}
  expect(await profile(db, author.id, author, null, bad)).toMatchObject(empty)
  await syncGithubProfile(db, author, bad)
  expect(await db.prepare('SELECT * FROM github_profiles').first()).toEqual({
    author_id: author.id,
    author_login: author.login,
    name: null,
    bio: null,
    website: null,
    avatar_url: null,
    updated_at: 100,
  })
  await syncGithubProfile(db, author, {...github, observedAt: Number.MAX_SAFE_INTEGER + 1})
  expect(await profile(db, author.id, author, null)).toMatchObject(empty)
  for (const value of [
    'http://avatars.githubusercontent.com/u/101',
    'https://name@avatars.githubusercontent.com/u/101',
    'https://avatars.githubusercontent.com:8080/u/101',
    'https://avatars.githubusercontent.com@other.example/',
    'javascript:alert(1)',
  ])
    expect(githubAvatarUrl(value)).toBeNull()
})

it('combines native activity across renames, including replies in other people’s discussions', async () => {
  const own = crypto.randomUUID()
  const other = crypto.randomUUID()
  const reply = crypto.randomUUID()
  const post = db.prepare(`
    INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)
  `)
  const comment = db.prepare(`
    INSERT INTO forum_comments(id, post_id, author_id, author_login, body, created_at, parent_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const parent = crypto.randomUUID()
  await db.batch([
    post.bind(own, author.id, 'old', 'My question', 'x'.repeat(300), 1),
    post.bind(other, reader.id, reader.login, 'Other question', 'Body', 2),
    comment.bind(parent, other, reader.id, reader.login, 'Parent', 3, null),
    comment.bind(reply, other, author.id, author.login, 'Answer', 4, parent),
  ])
  expect(await read()).toEqual({
    author,
    name: null,
    avatarUrl: null,
    useGitHub: true,
    bio: '',
    website: null,
    postCount: 1,
    commentCount: 1,
    articleCount: 0,
    next: null,
    items: [
      {kind: 'comment', id: reply, postId: other, title: 'Other question', excerpt: 'Answer', createdAt: 4},
      {kind: 'discussion', id: own, postId: own, title: 'My question', excerpt: 'x'.repeat(240), createdAt: 1},
    ],
  })
  const remove = db.prepare('DELETE FROM forum_posts WHERE id = ?')
  await remove.bind(own).run()
  expect(await read()).toMatchObject({author, postCount: 0, commentCount: 1})
  await remove.bind(other).run()
  await expect(read()).rejects.toMatchObject({status: 404})
})

it('paginates by timestamp, ID and kind while keeping totals and login current', async () => {
  const ids = Array.from({length: 20}, () => crypto.randomUUID()).sort()
  const post = db.prepare(`
    INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at) VALUES (?, 101, ?, 'Title', 'Body', ?)
  `)
  const comment = db.prepare(`
    INSERT INTO forum_comments(id, post_id, author_id, author_login, body, created_at) VALUES (?, ?, 101, 'old', 'Reply', 10)
  `)
  const article = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, created_at)
    VALUES (?, 27, 'https://blog.example/posts/test', 101, 'old', 'Title', 'Excerpt', 10)
  `)
  await db.batch([...ids.map(id => post.bind(id, 'old', 10)), comment.bind(ids[0], ids[0]), article.bind(ids[0])])
  await saveProfile(db, author, {bio: 'Hello'})
  const first = await read()
  expect(first).toMatchObject({author, postCount: 20, commentCount: 1, articleCount: 1})
  expect(first.items.map(row => row.id)).toEqual(ids.toReversed())
  expect(first.next).toBeTruthy()
  await post.bind(crypto.randomUUID(), 'renamed', Date.now() + 1).run()
  const last = await read(first.next)
  expect(last).toMatchObject({
    author: {...author, login: 'renamed'},
    bio: 'Hello',
    postCount: 21,
    commentCount: 1,
    articleCount: 1,
    items: [
      {kind: 'comment', id: ids[0]},
      {kind: 'article', id: ids[0]},
    ],
    next: null,
  })
  for (const cursor of ['', 'bad', '10:bad:comment', `10:${ids[0]}:invalid`, `10:${ids[0]}:comment:extra`])
    await expect(read(cursor)).rejects.toMatchObject({status: 400})
})

it('rejects impersonation and invalid fields without overwriting the saved profile', async () => {
  const bio = 'a'.repeat(280)
  await saveProfile(db, author, {bio, website: null})
  for (const data of [
    {bio: 'Hello', id: reader.id},
    {bio: 'Hello', login: reader.login},
    {useGitHub: true, bio: 'Hello'},
    {useGitHub: true, id: reader.id},
    {useGitHub: 'true'},
    {bio: 4},
    {bio: 'bad\0bio'},
    {bio: bio + 'a'},
  ])
    await expect(saveProfile(db, author, data)).rejects.toMatchObject({status: 400})
  for (const website of [
    false,
    '/relative',
    'javascript:alert(1)',
    'http://blog.example',
    'https:blog.example',
    'https://',
    'https://bad host',
    'https://user@example.com',
    'https://user:pass@example.com',
    'https://example.com:bad',
    'https://example.com/' + 'x'.repeat(2048),
  ])
    await expect(saveProfile(db, author, {bio: '', website})).rejects.toMatchObject({status: 400})
  expect(await read()).toMatchObject({author, bio, website: null})
  await expect(profile(db, reader.id, author, null)).rejects.toMatchObject({status: 404})
})
