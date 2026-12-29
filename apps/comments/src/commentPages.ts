import type {Comment, Page, Thread} from './types'

// GitHub returns the first and last pages. Keep one ordered list so a card's
// editor survives sort changes and the two pages meeting in the middle.
export interface CommentPages {
  nodes: Comment[]
  totalCount: number
  split: number
  after?: string | null
  before?: string | null
}

export function readComments(thread: Thread | null, previous?: CommentPages): CommentPages {
  const first = thread?.comments
  const last = thread?.tailComments
  const front = first?.nodes ?? []
  const frontIds = new Set(front.map(c => c.id))
  const back = last?.nodes.filter(c => !frontIds.has(c.id)) ?? []
  const prior = new Map(previous?.nodes.map(c => [c.id, c]))
  const nodes = [...front, ...back].map(comment => {
    // A refresh includes only the five latest replies. Retain earlier replies
    // displayed after a local post, updating any that are still in the response.
    const replies = prior.get(comment.id)?.replies
    if (!replies || replies.nodes.length <= comment.replies.nodes.length || comment.deletedAt) return comment
    const byId = new Map(replies.nodes.map(reply => [reply.id, reply]))
    for (const reply of comment.replies.nodes) byId.set(reply.id, reply)
    return {...comment, replies: {...replies, totalCount: comment.replies.totalCount, nodes: [...byId.values()]}}
  })
  const gap =
    first?.pageInfo.hasNextPage &&
    (!last || (last.pageInfo.hasPreviousPage && back.length === last.nodes.length)) &&
    nodes.length < (first.totalCount ?? Infinity)
  const totalCount = first?.totalCount ?? nodes.length + (gap ? 1 : 0)

  if (!gap) return {nodes, totalCount, split: nodes.length}

  if (previous?.nodes.length) {
    // Revalidation refreshes the ends without dropping pages loaded in between.
    const fresh = new Map(nodes.map(c => [c.id, c]))
    const merged = previous.nodes.map(c => {
      const updated = fresh.get(c.id)
      fresh.delete(c.id)
      return updated ?? c
    })
    const combined = [...merged, ...fresh.values()]
    if (combined.length >= totalCount) return {nodes: combined, totalCount, split: combined.length}
    if (previous.after || previous.before) return {...previous, nodes: combined, totalCount}
  }

  return {
    nodes,
    totalCount,
    split: front.length,
    after: first.pageInfo.endCursor,
    before: last?.pageInfo.startCursor,
  }
}

export function insertPage(current: CommentPages, page: Page<Comment>, backward: boolean): CommentPages {
  const {nodes, split, totalCount} = current
  const ids = new Set(nodes.map(c => c.id))
  const added = page.nodes.filter(c => !ids.has(c.id))
  const combined = [...nodes.slice(0, split), ...added, ...nodes.slice(split)]
  const more = backward ? page.pageInfo.hasPreviousPage : page.pageInfo.hasNextPage
  if (!more || !added.length || added.length < page.nodes.length || combined.length >= totalCount) {
    return {nodes: combined, split: combined.length, totalCount}
  }
  return backward
    ? {...current, nodes: combined, before: page.pageInfo.startCursor}
    : {...current, nodes: combined, after: page.pageInfo.endCursor, split: split + added.length}
}
