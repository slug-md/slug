import type {D1Database} from '@cloudflare/workers-types'
import {REACTION_CONTENTS, type ReactionContent} from '@slug/contract'
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import type {Feed, Reply, Thread, Viewer} from '../src/model'
import {forum} from '../worker/forum'
import {migrate} from './database'

let db: D1Database
let dispose: () => Promise<void>
const author = {id: 101, login: 'writer'}
const reader = {id: 102, login: 'reader'}
const moderator = {id: 103, login: 'moderator'}
const upvote = {action: 'upvote', upvoted: true}
const heart = {action: 'react', content: 'HEART', reacted: true}
const empty = {upvoteCount: 0, viewerHasUpvoted: false, reactionGroups: []}
const group = (content: ReactionContent, totalCount: number, viewerHasReacted: boolean) => ({
  content,
  reactors: {totalCount},
  viewerHasReacted,
})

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

function request(path: string, viewer: Viewer | null = null, data: Record<string, unknown> | null = null) {
  return forum(db, new URL('https://community.example/api/' + path), viewer, data, [moderator.id])
}

const feed = (search = '', viewer: Viewer | null = null) => request('feed?' + search, viewer) as Promise<Feed>
const thread = (id: string, viewer: Viewer | null = null, search = '') =>
  request('posts/' + id + '?' + search, viewer) as Promise<Thread>
const create = (data: Record<string, unknown> = {}) =>
  request('posts', author, {title: 'A question', body: 'Looking for **ideas**.', ...data}) as Promise<{id: string}>
const act = (post: string, user: Viewer | null, data: Record<string, unknown>) => request('posts/' + post, user, data)
const reply = (post: string, user: Viewer, body: string, parentId?: string) =>
  act(post, user, {action: 'comment', body, parentId}) as Promise<Reply>
const edit = (post: string, user: Viewer, data: Record<string, unknown>) =>
  act(post, user, {action: 'edit', ...data}) as Promise<{editedAt: number}>

it('reads native posts and Markdown comments anonymously, using only server-side identity', async () => {
  expect(await feed()).toEqual({items: [], topics: [], next: null})
  const {id} = await create({author: moderator, locked: true, topic: '  Open-Source  ', createdAt: 1})
  const comment = await act(id, reader, {action: 'comment', body: '  A **reply**  ', author: moderator})
  const result = await thread(id)
  expect(result.post).toMatchObject({
    ...empty,
    id,
    author,
    topic: 'open-source',
    kind: 'discussion',
    locked: false,
    commentCount: 1,
    body: 'Looking for **ideas**.',
  })
  expect(result.post.createdAt).toBeGreaterThan(1)
  expect(result.comments).toMatchObject([{...comment, author: reader, body: 'A **reply**', ...empty}])
  const {items} = await feed()
  expect(items).toMatchObject([{id, commentCount: 1, author, excerpt: 'Looking for **ideas**.'}])
  expect(items[0]).not.toHaveProperty('body')
})

it('mixes external metadata with discussions but does not accept imports or local interactions on articles', async () => {
  const {id} = await create({topic: 'web'})
  const articleId = crypto.randomUUID()
  const url = 'https://blog.example/journal/posts/100%25'
  const insert = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    VALUES (?, 27, ?, 101, 'writer', 'An article', '100% open', 'web', 1234)
  `)
  await insert.bind(articleId, url).run()
  const article = {
    id: articleId,
    author,
    title: 'An article',
    excerpt: '100% open',
    kind: 'article',
    topic: 'web',
    topics: ['web'],
    createdAt: 1234,
    canonicalUrl: url,
  }
  expect(await feed()).toMatchObject({items: [{id}, article], topics: [{topic: 'web', count: 2}]})
  expect((await feed('kind=article&topic=web&q=100%25')).items).toEqual([article])
  expect((await feed('kind=discussion&q=IDEAS')).items).toMatchObject([{id}])
  expect((await feed('topic=other')).items).toEqual([])
  expect((await feed('q=WRITER')).items).toHaveLength(2)
  await expect(create({kind: 'article', canonicalUrl: url})).rejects.toMatchObject({status: 400})
  await expect(thread(articleId)).rejects.toMatchObject({status: 404})
  for (const data of [
    {action: 'comment', body: 'no'},
    upvote,
    heart,
    {action: 'delete'},
    {action: 'lock', locked: true},
  ]) {
    await expect(act(articleId, moderator, data)).rejects.toThrow()
  }
  expect((await feed('kind=article')).items).toEqual([article])
  const threadUrl = 'https://comments.example/thread/?owner=writer&repo=journal&article=' + encodeURIComponent(url)
  await db.prepare('UPDATE blog_articles SET thread_url = ? WHERE id = ?').bind(threadUrl, articleId).run()
  expect((await feed('kind=article', reader)).items).toEqual([{...article, threadUrl}])
})

it('paginates the merged feed using all tie-breakers even after new posts arrive', async () => {
  const ids = Array.from({length: 20}, () => crypto.randomUUID()).sort()
  const post = db.prepare(`
    INSERT INTO forum_posts(id, author_id, author_login, title, body, topic, created_at)
    VALUES (?, 101, 'writer', 'Title', 'Body', 'hello', 1234)
  `)
  const article = db.prepare(`
    INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
    VALUES (?, 27, 'https://example.com/post', 101, 'writer', 'Title', 'Excerpt', 'hello', 1234)
  `)
  await db.batch([...ids.map(id => post.bind(id)), article.bind(ids[0])])
  await act(ids[0], reader, upvote)
  await act(ids[0], reader, heart)
  const first = await feed('topic=hello', reader)
  expect(first.items.map(row => row.id)).toEqual(ids.toReversed())
  expect(first.items.at(-1)).toMatchObject({
    upvoteCount: 1,
    viewerHasUpvoted: true,
    reactionGroups: [group('HEART', 1, true)],
  })
  expect(first.next).toBeTruthy()
  await create({topic: 'hello'})
  const rest = await feed('topic=hello&cursor=' + first.next, reader)
  expect(rest.items).toMatchObject([{kind: 'article', id: ids[0]}])
  expect(rest.items[0]).not.toHaveProperty('upvoteCount')
  expect(rest.items[0]).not.toHaveProperty('reactionGroups')
  expect(rest.next).toBeNull()
  expect(rest.topics).toEqual([])
})

it('preserves concurrent comments and returns the newest page first in chronological order', async () => {
  const {id} = await create()
  await Promise.all(Array.from({length: 32}, (_, i) => act(id, reader, {action: 'comment', body: 'Reply ' + i})))
  const first = await thread(id)
  expect(first.post.commentCount).toBe(32)
  expect(first.next).toBeTruthy()
  const second = await thread(id, null, 'cursor=' + first.next)
  expect(second.next).toBeNull()
  const comments = [...second.comments, ...first.comments]
  expect(new Set(comments.map(c => c.id)).size).toBe(32)
  expect(comments).toEqual(comments.toSorted((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))
})

it('keeps concurrent votes and reactions idempotent, scoped to the discussion and viewer', async () => {
  const {id} = await create()
  const other = await create()
  const {id: commentId} = await reply(id, reader, 'OK')
  const actions = [upvote, heart, {...upvote, commentId}, {...heart, commentId}]
  await Promise.all([reader, reader, author].flatMap(user => actions.map(action => act(id, user, action))))
  const own = {upvoteCount: 2, viewerHasUpvoted: true, reactionGroups: [group('HEART', 2, true)]}
  const publicCounts = {upvoteCount: 2, viewerHasUpvoted: false, reactionGroups: [group('HEART', 2, false)]}
  expect(await thread(id, {...reader, login: 'renamed'})).toMatchObject({post: own, comments: [own]})
  expect(await thread(id)).toMatchObject({post: publicCounts, comments: [publicCounts]})
  for (const action of [upvote, heart]) {
    await expect(act(other.id, reader, {...action, commentId})).rejects.toMatchObject({status: 404})
    await expect(act(id, reader, {...action, commentId: crypto.randomUUID()})).rejects.toMatchObject({status: 404})
  }
  await expect(act(other.id, moderator, {action: 'delete', commentId})).rejects.toMatchObject({status: 403})
  const remaining = {upvoteCount: 1, viewerHasUpvoted: false, reactionGroups: [group('HEART', 1, false)]}
  for (const target of [{}, {commentId}]) {
    await act(id, reader, {...target, ...upvote, upvoted: false})
    expect(await act(id, reader, {...target, ...heart, reacted: false})).toEqual(remaining)
    expect(await act(id, reader, {...target, ...upvote, upvoted: false})).toEqual(remaining)
  }
  expect((await feed('', reader)).items.find(item => item.id === id)).toMatchObject(remaining)
  expect((await thread(id, reader)).comments).toMatchObject([remaining])
  await act(id, author, {action: 'delete'})
  await expect(thread(id)).rejects.toMatchObject({status: 404})
  for (const table of ['post_engagement', 'forum_comments', 'comment_engagement']) {
    expect(await db.prepare('SELECT count(*) AS n FROM ' + table).first('n')).toBe(0)
  }
})

it('tracks each emoji independently from votes and ignores a supplied user ID', async () => {
  const {id} = await create()
  await act(id, reader, {...upvote, userId: author.id})
  for (const content of REACTION_CONTENTS) await act(id, reader, {...heart, content, userId: author.id})
  const {post} = await thread(id, reader)
  expect(post).toMatchObject({upvoteCount: 1, viewerHasUpvoted: true})
  expect(post.reactionGroups).toHaveLength(REACTION_CONTENTS.length)
  expect(post.reactionGroups).toEqual(expect.arrayContaining(REACTION_CONTENTS.map(content => group(content, 1, true))))
  await act(id, reader, {...heart, reacted: false})
  const other = (await thread(id, author)).post
  expect(other.viewerHasUpvoted).toBe(false)
  expect(other.reactionGroups).toHaveLength(REACTION_CONTENTS.length - 1)
  expect(other.reactionGroups.some(item => item.viewerHasReacted || item.content === 'HEART')).toBe(false)
})

it('allows reactions on nested replies but rejects upvotes until a reply becomes a top-level comment', async () => {
  const {id} = await create()
  const root = await reply(id, reader, 'Original')
  const child = await reply(id, author, 'Reply', root.id)
  const nested = await reply(id, reader, 'Nested', child.id)
  const reactions = {reactionGroups: [group('HEART', 1, true)]}
  for (const comment of [child, nested]) {
    expect(comment).not.toHaveProperty('upvoteCount')
    expect(comment).not.toHaveProperty('viewerHasUpvoted')
    const commentId = comment.id
    expect(await act(id, reader, {...heart, commentId})).toEqual(reactions)
    await expect(act(id, reader, {...upvote, commentId})).rejects.toMatchObject({status: 400})
  }
  await act(id, reader, {...upvote, commentId: root.id})
  await act(id, reader, {action: 'delete', commentId: root.id})
  const result = await thread(id, reader)
  expect(result.comments[0]).toMatchObject({...empty, ...reactions, parent: null})
  expect(result.comments[1]).not.toHaveProperty('upvoteCount')
  expect(await act(id, reader, {...upvote, commentId: child.id})).toEqual({
    upvoteCount: 1,
    viewerHasUpvoted: true,
    ...reactions,
  })
})

it('checks moderation and ownership by ID, including when names change or a thread is locked', async () => {
  const {id} = await create()
  await act(id, reader, {action: 'comment', body: 'OK'})
  const commentId = (await thread(id)).comments[0].id
  const lock = {action: 'lock', locked: true}
  await expect(act(id, {...author, login: moderator.login}, lock)).rejects.toMatchObject({status: 403})
  await expect(act(id, {...reader, login: author.login}, {action: 'delete'})).rejects.toMatchObject({status: 403})
  await expect(act(id, author, {action: 'delete', commentId})).rejects.toMatchObject({status: 403})
  await act(id, reader, upvote)
  await act(id, reader, {...heart, commentId})
  await act(id, moderator, lock)
  expect((await thread(id)).post.locked).toBe(true)
  await expect(act(id, author, {action: 'comment', body: 'no'})).rejects.toMatchObject({status: 403})
  await expect(act(id, moderator, heart)).rejects.toMatchObject({status: 403})
  await expect(act(id, author, {...upvote, commentId})).rejects.toMatchObject({status: 403})
  await expect(act(id, reader, {...upvote, upvoted: false})).rejects.toMatchObject({status: 403})
  await expect(act(id, reader, {...heart, reacted: false, commentId})).rejects.toMatchObject({status: 403})
  expect(await thread(id, reader)).toMatchObject({
    post: {upvoteCount: 1, viewerHasUpvoted: true, reactionGroups: []},
    comments: [{...empty, reactionGroups: [group('HEART', 1, true)]}],
  })
  await act(id, {...reader, login: 'new-name'}, {action: 'delete', commentId})
  expect((await thread(id)).comments).toEqual([])
  await act(id, moderator, {...lock, locked: false})
  await act(id, reader, {action: 'comment', body: 'ok'})
  await act(id, moderator, {action: 'delete'})
  await expect(thread(id)).rejects.toMatchObject({status: 404})
})

it('rejects anonymous writes and malformed inputs without mutating state', async () => {
  await expect(request('posts', null, {title: 'Title', body: 'Body'})).rejects.toMatchObject({status: 401})
  for (const data of [
    {title: ' '},
    {title: 'x'.repeat(161)},
    {title: 'two\nlines'},
    {topic: '*'},
    {body: []},
    {body: 'x'.repeat(32001)},
  ])
    await expect(create(data)).rejects.toMatchObject({status: 400})
  for (const search of ['kind=foo', 'topic=!', 'q=' + 'x'.repeat(101), 'cursor=', 'cursor=bad'])
    await expect(feed(search)).rejects.toMatchObject({status: 400})
  const {id} = await create()
  for (const action of [upvote, heart]) await expect(act(id, null, action)).rejects.toMatchObject({status: 401})
  for (const data of [
    {action: 'comment', body: ' '},
    {action: 'comment', body: 'x'.repeat(8001)},
    {action: 'like', liked: true},
    {action: 'downvote', downvoted: true},
    {action: 'upvote'},
    {...upvote, upvoted: 1},
    {...upvote, commentId: null},
    {...heart, content: 'UPVOTE'},
    {...heart, content: 'heart'},
    {...heart, content: ['HEART']},
    {...heart, reacted: 'false'},
    {...heart, commentId: 'invalid'},
    {action: 'delete', commentId: null},
    {action: 'bad'},
  ])
    await expect(act(id, author, data)).rejects.toMatchObject({status: 400})
  await expect(thread(id, null, 'cursor=invalid')).rejects.toMatchObject({status: 400})
  expect((await feed()).items).toMatchObject([{id, commentCount: 0, ...empty}])
})

it('returns the stored reply and keeps descendants when a parent is deleted', async () => {
  const {id} = await create()
  const parent = await reply(id, reader, 'Original')
  const child = await reply(id, author, 'Answer', parent.id)
  const grandchild = await reply(id, reader, 'Thank you', child.id)
  expect(parent).toMatchObject({parent: null, editedAt: null})
  expect(child.parent).toEqual({id: parent.id, author: reader})
  expect(grandchild.parent).toEqual({id: child.id, author})
  expect((await thread(id)).comments).toEqual([parent, child, grandchild])
  await act(id, reader, {action: 'delete', commentId: parent.id})
  const result = await thread(id)
  expect(result.post.commentCount).toBe(2)
  expect(result.comments).toEqual([{...child, parent: null, ...empty}, grandchild])
  await expect(reply(id, reader, 'late', parent.id)).rejects.toMatchObject({status: 404})
  await expect(thread(id, null, 'comment=' + parent.id)).rejects.toMatchObject({status: 404})
})

it('rejects missing, invalid, cross-discussion and locked reply targets', async () => {
  const {id} = await create()
  const other = await create()
  const {id: parent} = await reply(id, reader, 'Original')
  for (const parentId of ['', null, 1, 'bad-target'])
    await expect(act(id, reader, {action: 'comment', body: 'no', parentId})).rejects.toMatchObject({status: 400})
  await expect(reply(other.id, author, 'no', parent)).rejects.toMatchObject({status: 404})
  await expect(reply(id, reader, 'no', crypto.randomUUID())).rejects.toMatchObject({status: 404})
  await expect(thread(other.id, reader, 'comment=' + parent)).rejects.toMatchObject({status: 404})
  await act(id, moderator, {action: 'lock', locked: true})
  await expect(reply(id, author, 'no', parent)).rejects.toMatchObject({status: 403})
  expect((await thread(id)).post.commentCount).toBe(1)
  expect((await thread(other.id)).post.commentCount).toBe(0)
})

it('ends a focused page at the requested reply and keeps older rows reachable without duplicates', async () => {
  const {id} = await create()
  const ids = Array.from({length: 64}, () => crypto.randomUUID()).sort()
  const insert = db.prepare(`
    INSERT INTO forum_comments(id, post_id, author_id, author_login, body, parent_id, created_at)
    VALUES (?, ?, 102, 'reader', 'A comment', ?, 1000)
  `)
  await db.batch(ids.map((commentId, i) => insert.bind(commentId, id, ids[i - 1] ?? null)))
  await act(id, reader, {...upvote, commentId: ids[0]})
  await act(id, reader, {...heart, commentId: ids[32]})
  const newest = await thread(id)
  expect(newest.comments.map(c => c.id)).toEqual(ids.slice(-30))
  expect(newest.comments[0].parent).toEqual({id: ids[33], author: reader})
  const focus = 'comment=' + ids[32]
  const page = await thread(id, null, focus)
  expect(page.comments.map(c => c.id)).toEqual(ids.slice(3, 33))
  expect(page.comments.at(-1)?.parent).toEqual({id: ids[31], author: reader})
  expect(page.comments.at(-1)?.reactionGroups).toEqual([group('HEART', 1, false)])
  expect(page.comments.at(-1)).not.toHaveProperty('upvoteCount')
  expect(page.post.commentCount).toBe(64)
  const older = await thread(id, reader, 'cursor=' + page.next)
  expect(older.comments.map(c => c.id)).toEqual(ids.slice(0, 3))
  expect(older.comments[0]).toMatchObject({upvoteCount: 1, viewerHasUpvoted: true})
  expect(older.next).toBeNull()
  await expect(thread(id, reader, focus + '&cursor=' + page.next)).rejects.toMatchObject({status: 400})
  await expect(thread(id, reader, 'comment=bad')).rejects.toMatchObject({status: 400})
})

it('preserves ownership, parent links, votes and reactions across edits', async () => {
  const {id} = await create({topic: 'drafts'})
  const parent = await reply(id, author, 'First')
  const child = await reply(id, reader, 'Second', parent.id)
  await act(id, reader, upvote)
  await act(id, reader, heart)
  await act(id, author, {...heart, commentId: child.id})
  const before = await thread(id)
  expect(before.post.editedAt).toBeNull()
  const postChange = await edit(
    id,
    {...author, login: 'renamed'},
    {title: 'Revised', topic: 'Notes', body: 'Edited', editedAt: null},
  )
  const replyChange = await edit(id, reader, {commentId: child.id, body: 'Updated', editedAt: null})
  const after = await thread(id)
  expect(postChange.editedAt).toBeGreaterThan(before.post.createdAt)
  expect(replyChange.editedAt).toBeGreaterThan(child.createdAt)
  expect(after.post).toEqual({
    ...before.post,
    ...postChange,
    title: 'Revised',
    topic: 'notes',
    body: 'Edited',
    excerpt: 'Edited',
  })
  expect(after.comments).toEqual([
    parent,
    {...child, ...replyChange, body: 'Updated', reactionGroups: [group('HEART', 1, false)]},
  ])
  const page = await feed('topic=notes&q=Edited')
  expect(page.items).toMatchObject([
    {
      id,
      title: 'Revised',
      topic: 'notes',
      excerpt: 'Edited',
      upvoteCount: 1,
      reactionGroups: [group('HEART', 1, false)],
    },
  ])
  expect(page.items[0]).not.toHaveProperty('editedAt')
  const next = await edit(id, author, {...postChange, body: 'Body only'})
  expect((await thread(id)).post).toMatchObject({...next, title: 'Revised', topic: 'notes', body: 'Body only'})
  await edit(id, author, {...next, topic: null, body: 'Final'})
  expect((await thread(id)).post.topic).toBeNull()
})

it('allows only the original author to edit unlocked content, including comments by other people', async () => {
  const {id} = await create()
  const other = await create()
  const {id: commentId} = await reply(id, reader, 'One')
  const change = {body: 'Edited', editedAt: null}
  for (const viewer of [moderator, {...reader, login: author.login}])
    await expect(edit(id, viewer, change)).rejects.toMatchObject({status: 403})
  for (const viewer of [moderator, author])
    await expect(edit(id, viewer, {...change, commentId})).rejects.toMatchObject({status: 403})
  await expect(edit(other.id, reader, {...change, commentId})).rejects.toMatchObject({status: 404})
  await act(id, moderator, {action: 'lock', locked: true})
  await expect(edit(id, author, change)).rejects.toMatchObject({status: 403})
  await expect(edit(id, reader, {...change, commentId})).rejects.toMatchObject({status: 403})
  expect(await thread(id)).toMatchObject({post: {editedAt: null}, comments: [{editedAt: null, body: 'One'}]})
})

it('accepts only one edit of each version and strictly increases the version for posts and comments', async () => {
  const {id} = await create()
  const comment = await reply(id, reader, 'A comment')
  for (const [viewer, commentId] of [
    [author, undefined],
    [reader, comment.id],
  ] as const) {
    const read = async () => {
      const result = await thread(id)
      return commentId ? result.comments[0] : result.post
    }
    let version: number | null = null
    for (const round of [1, 2]) {
      const changes = ['A', 'B'].map(letter => ({body: letter + round, commentId, editedAt: version}))
      const results = await Promise.allSettled(changes.map(change => edit(id, viewer, change)))
      const winner = results.findIndex(result => result.status === 'fulfilled')
      expect(winner).toBeGreaterThanOrEqual(0)
      expect(results[1 - winner]).toMatchObject({status: 'rejected', reason: {status: 409}})
      const row = await read()
      expect(row.body).toBe(changes[winner].body)
      expect(row.editedAt).toBeGreaterThan(version ?? row.createdAt)
      version = row.editedAt
    }
    await expect(edit(id, viewer, {body: 'Stale', commentId, editedAt: null})).rejects.toMatchObject({status: 409})
  }
})

it('rejects invalid edit versions, targets, metadata and text', async () => {
  const {id} = await create()
  const {id: commentId} = await reply(id, author, 'Hello')
  for (const change of [
    {editedAt: undefined},
    {editedAt: '1'},
    {editedAt: -1},
    {editedAt: 1.5},
    {title: ''},
    {title: 'two\nlines'},
    {topic: 'invalid!'},
    {body: ''},
    {body: 'x'.repeat(32001)},
    {commentId, body: 'x'.repeat(8001)},
    {commentId, title: 'invalid'},
    {commentId, topic: 'wrong'},
    {commentId: null},
    {parentId: commentId},
  ])
    await expect(edit(id, author, {body: 'No', editedAt: null, ...change})).rejects.toMatchObject({status: 400})
  expect(await thread(id)).toMatchObject({post: {editedAt: null}, comments: [{editedAt: null, body: 'Hello'}]})
})
