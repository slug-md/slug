import {REACTION_CONTENTS} from '@slug/contract'
import {unified} from 'unified'
import parse from 'remark-parse'
import gfm from 'remark-gfm'
import rehype from 'remark-rehype'
import sanitize from 'rehype-sanitize'
import stringify from 'rehype-stringify'
import type {Comment, Entry, Page, Thread} from '../../comments/src/types'

// This mock upstream lives only in the local Worker. A blog disconnect removes
// the article from Community, while the discussion survives until a restart.
const threads = new Map<string, Thread>()
const markdown = unified().use(parse).use(gfm).use(rehype).use(sanitize).use(stringify)

function page<T>(...nodes: T[]): Page<T> {
  return {nodes, totalCount: nodes.length, pageInfo: {hasNextPage: false, endCursor: null}}
}

function entry(bodyHTML: string, login = 'river'): Entry {
  return {
    id: crypto.randomUUID(),
    author: {login, avatarUrl: 'https://avatars.githubusercontent.com/u/10137?s=64'},
    bodyHTML,
    createdAt: new Date().toISOString(),
    isMinimized: false,
    upvoteCount: 0,
    viewerHasUpvoted: false,
    reactionGroups: [],
  }
}

function demoDiscussion(repo: string): Thread {
  const first = entry('<p>I took the same route last spring.</p>', 'ivyink')
  return {
    id: crypto.randomUUID(),
    url: 'https://github.com/river/' + repo + '/discussions/1',
    locked: false,
    upvoteCount: 0,
    viewerHasUpvoted: false,
    reactionGroups: [],
    comments: page<Comment>({...first, replies: page<Entry>()}),
  }
}

function subjects(thread: Thread) {
  return [thread, ...thread.comments.nodes.flatMap(comment => [comment, ...comment.replies.nodes])]
}

function error(status: number, message: string) {
  return Response.json({error: message}, {status})
}

export async function demoThread(request: Request, signedIn: boolean): Promise<Response> {
  const {origin, searchParams} = new URL(request.url)
  const repo = searchParams.get('repo') ?? ''
  const article = searchParams.get('article')
  if (
    searchParams.get('owner') !== 'river' ||
    !['journal', 'maps', 'notes'].includes(repo) ||
    article !== 'https://river.example/' + repo + '/posts/100%25'
  )
    return error(404, 'Demo thread not found.')

  const thread = threads.get(article) ?? demoDiscussion(repo)
  threads.set(article, thread)
  if (request.method === 'GET') {
    const view = structuredClone(thread)
    if (!signedIn) {
      for (const subject of subjects(view)) {
        subject.viewerHasUpvoted = false
        for (const group of subject.reactionGroups ?? []) group.viewerHasReacted = false
      }
    }
    return Response.json(
      {login: signedIn ? 'river' : null, thread: view, origin: new URL(article).origin},
      {headers: {'Cache-Control': 'private, no-store'}},
    )
  }
  if (request.method !== 'POST') return error(405, 'Unsupported method.')
  if (!signedIn) return error(401, 'Sign in to participate.')
  if (request.headers.get('Origin') !== origin) return error(403, 'Invalid origin.')
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return error(415, 'Expected JSON.')
  const data = await request.json().catch(() => null)
  if (!data || typeof data !== 'object') return error(400, 'Invalid JSON.')
  const {action, target, body, add, content} = data as Record<string, unknown>
  if (action === 'preview' || action === 'comment' || action === 'reply') {
    if (typeof body !== 'string' || !body.trim() || body.length > 65536) return error(400, 'Enter a comment.')
    const html = String(markdown.processSync(body))
    if (action === 'preview') return Response.json({html})
    const comment = entry(html)
    if (action === 'reply') {
      const parent = thread.comments.nodes.find(item => item.id === target)
      if (!parent) return error(404, 'Comment not found.')
      parent.replies.totalCount = parent.replies.nodes.push(comment)
      return Response.json({comment})
    }
    const created = {...comment, replies: page<Entry>()}
    thread.comments.totalCount = thread.comments.nodes.push(created)
    return Response.json({comment: created})
  }
  const subject = subjects(thread).find(item => item.id === target)
  if (!subject) return error(404, 'Unknown discussion item.')
  if (typeof add !== 'boolean') return error(400, 'Expected a selection.')
  if (action === 'upvote') {
    subject.upvoteCount = Number(add)
    subject.viewerHasUpvoted = add
  } else if (action === 'reaction') {
    const emoji = REACTION_CONTENTS.find(name => name === content)
    if (!emoji) return error(400, 'Unknown reaction.')
    subject.reactionGroups = (subject.reactionGroups ?? []).filter(group => group.content !== emoji)
    if (add) subject.reactionGroups.push({content: emoji, reactors: {totalCount: 1}, viewerHasReacted: true})
  } else return error(400, 'Unknown discussion action.')
  const {id, reactionGroups, viewerHasUpvoted, upvoteCount} = subject
  return Response.json({subject: {id, reactionGroups, viewerHasUpvoted, upvoteCount}})
}
