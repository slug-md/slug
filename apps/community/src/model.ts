import type {Reaction} from 'comments/types'

export interface GitHubProfile {
  name: string | null
  bio: string | null
  website: string | null
  avatarUrl: string | null
  observedAt: number
}

export interface Viewer {
  avatarUrl?: string
  id: number
  login: string
}

export interface Session {
  viewer: Viewer | null
  moderator: boolean
  demo: boolean
}

export interface BlogSource {
  repoId: number
  repo: string
  baseUrl: string
  articles: number
  syncedAt: number
}

export interface Filters {
  scope: 'following' | null
  kind: string | null
  topic: string | null
  q: string | null
}

export interface FollowStatus {
  following: boolean
  followerCount: number
}

export interface FollowingList {
  items: {id: number; login: string | null; avatarUrl?: string}[]
  next: string | null
  total: number
}

export interface TopicSummary {
  topic: string
  count: number
  latest: number | null
  following: boolean
}

export interface TopicInfo extends TopicSummary {
  authors: Viewer[]
}

export interface TopicList {
  items: TopicSummary[]
  next: string | null
  total: number
}

export interface Entry {
  id: string
  title: string
  author: Viewer
  topic: string | null
  createdAt: number
  excerpt: string
  bookmarked?: boolean
}

export interface ReadingList {
  id: string
  name: string
  count: number
}

export interface ListOverview {
  lists: ReadingList[]
  total: number
}

export interface BookmarkDetails extends ListOverview {
  saved: boolean
  listIds: string[]
}

export interface SavedEntry extends Entry {
  kind: 'article' | 'discussion'
  savedAt: number
  canonicalUrl: string | null
  readable: boolean
  topics: string[]
}

export interface SavedFeed {
  items: SavedEntry[]
  next: string | null
}

export interface Engagement {
  upvoteCount?: number
  viewerHasUpvoted?: boolean
  reactionGroups: Reaction[]
}

export interface Discussion extends Entry, Engagement {
  kind: 'discussion'
  locked: boolean
  commentCount: number
}

export interface Article extends Entry {
  kind: 'article'
  topics: string[]
  canonicalUrl: string
  threadUrl?: string
  readable?: boolean
}

export type FeedEntry = Discussion | Article

export interface Feed {
  items: FeedEntry[]
  next: string | null
  topics: {topic: string; count: number}[]
}

export type Activity = Pick<Entry, 'id' | 'title' | 'excerpt' | 'createdAt'> &
  ({kind: 'discussion' | 'comment'; postId: string} | Pick<Article, 'kind' | 'canonicalUrl' | 'threadUrl' | 'readable'>)

export interface Profile {
  name: string | null
  avatarUrl: string | null
  useGitHub: boolean
  author: Viewer
  bio: string
  website: string | null
  postCount: number
  commentCount: number
  articleCount: number
  items: Activity[]
  next: string | null
}

export interface Reply extends Engagement {
  parent: {id: string; author: Viewer} | null
  editedAt: number | null
  id: string
  author: Viewer
  body: string
  createdAt: number
}

export interface Thread {
  post: Discussion & {body: string; editedAt: number | null}
  comments: Reply[]
  next: string | null
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}
