import type {ReactionContent} from '@slug/contract'

export interface PageInfo {
  hasNextPage: boolean
  endCursor: string | null
  hasPreviousPage?: boolean
  startCursor?: string | null
}

export interface Page<T> {
  totalCount?: number
  nodes: T[]
  pageInfo: PageInfo
}

export interface Reaction {
  content: ReactionContent
  viewerHasReacted: boolean
  reactors: {totalCount: number}
}

export interface Author {
  login: string
  avatarUrl: string
  url?: string
}

export interface Entry {
  id: string
  url?: string
  author: Author | null
  authorAssociation?: string
  viewerDidAuthor?: boolean
  bodyHTML: string
  createdAt: string
  lastEditedAt?: string | null
  deletedAt?: string | null
  upvoteCount?: number
  viewerHasUpvoted?: boolean
  viewerCanUpvote?: boolean
  reactionGroups: Reaction[]
  isMinimized: boolean
}

export interface Comment extends Entry {
  replies: Page<Entry>
}

export interface Thread {
  id: string
  url: string
  locked: boolean
  upvoteCount?: number
  viewerHasUpvoted?: boolean
  viewerCanUpvote?: boolean
  reactionGroups?: Reaction[]
  comments: Page<Comment>
  tailComments?: Page<Comment>
}

export interface ThreadView {
  login: string | null
  thread: Thread | null
  origin: string
}

export type SubjectUpdate =
  | Pick<Entry, 'id' | 'reactionGroups' | 'upvoteCount' | 'viewerHasUpvoted'>
  | Pick<Entry, 'id' | 'upvoteCount' | 'viewerHasUpvoted'>
