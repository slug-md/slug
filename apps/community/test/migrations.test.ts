import type {D1Database} from '@cloudflare/workers-types'
import {expect, it} from 'vitest'
import {getPlatformProxy} from 'wrangler'
import {forum, thread} from '../worker/forum'
import {migrate} from './database'

it('backfills the existing topic of each article without replacing article IDs or author subscriptions', async () => {
  const {env, dispose} = await getPlatformProxy<{DB: D1Database}>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  const db = env.DB
  try {
    await migrate(db, file => file < '0009')
    const id = crypto.randomUUID()
    const insert = db.prepare(`
      INSERT INTO blog_articles(id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at)
      VALUES (?, 3, ?, 10, 'writer', 'Post', 'Excerpt', ?, 100)
    `)
    await db.batch([
      insert.bind(id, 'https://blog.example/tagged', 'tools'),
      insert.bind(crypto.randomUUID(), 'https://blog.example/untagged', null),
      db.prepare('INSERT INTO author_follows(follower_id, author_id, followed_at) VALUES (11, 10, 1)'),
    ])
    await migrate(db, file => file >= '0009')
    expect((await db.prepare('SELECT * FROM blog_article_topics').all()).results).toEqual([
      {article_id: id, topic: 'tools', position: 0},
    ])
    const url = new URL('https://community.example/api/feed?scope=following&topic=tools')
    expect(await forum(db, url, {id: 11, login: 'reader'}, null, [])).toMatchObject({
      items: [{id, topics: ['tools']}],
    })
    await db.prepare('DELETE FROM blog_articles').run()
    expect((await db.prepare('SELECT * FROM blog_article_topics').all()).results).toEqual([])
  } finally {
    await dispose()
  }
})

it('migrates likes to hearts on discussions, comments and replies with their original owners', async () => {
  const {env, dispose} = await getPlatformProxy<{DB: D1Database}>({
    configPath: new URL('../worker/wrangler.jsonc', import.meta.url).pathname,
    persist: false,
  })
  const db = env.DB
  try {
    await migrate(db, file => file < '0005')
    const id = crypto.randomUUID()
    const commentId = crypto.randomUUID()
    const replyId = crypto.randomUUID()
    const comment = db.prepare(`
      INSERT INTO forum_comments(id, post_id, author_id, author_login, body, created_at, parent_id)
      VALUES (?, ?, 101, 'author', 'Hello', ?, ?)
    `)
    await db.batch([
      db
        .prepare(
          "INSERT INTO forum_posts(id, author_id, author_login, title, body, created_at) VALUES (?, 101, 'author', 'Title', 'Body', 1)",
        )
        .bind(id),
      comment.bind(commentId, id, 2, null),
      comment.bind(replyId, id, 3, commentId),
      db.prepare('INSERT INTO post_likes(post_id, user_id) VALUES (?, 102), (?, 103)').bind(id, id),
      db.prepare('INSERT INTO comment_likes(comment_id, user_id) VALUES (?, 103), (?, 102)').bind(commentId, replyId),
    ])
    await migrate(db, file => file >= '0005')

    const reader = {id: 102, login: 'reader'}
    const hearts = (totalCount: number, viewerHasReacted: boolean) => [
      {content: 'HEART', reactors: {totalCount}, viewerHasReacted},
    ]
    const result = await thread(db, id, reader, null)
    expect(result.post).toMatchObject({upvoteCount: 0, viewerHasUpvoted: false, reactionGroups: hearts(2, true)})
    expect(result.comments).toMatchObject([
      {id: commentId, upvoteCount: 0, reactionGroups: hearts(1, false)},
      {id: replyId, parent: {id: commentId}, reactionGroups: hearts(1, true)},
    ])
    expect(result.comments[1]).not.toHaveProperty('upvoteCount')

    const url = new URL('https://community.example/api/posts/' + id)
    const remove = {action: 'react', content: 'HEART', reacted: false}
    await forum(db, url, reader, remove, [])
    await forum(db, url, reader, {...remove, commentId: replyId}, [])
    const other = await thread(db, id, {id: 103, login: 'other'}, null)
    expect(other.post.reactionGroups).toEqual(hearts(1, true))
    expect(other.comments.map(item => item.reactionGroups)).toEqual([hearts(1, true), []])
  } finally {
    await dispose()
  }
})
