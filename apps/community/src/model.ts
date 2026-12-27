export interface Viewer {
  id: number
  login: string
}

export interface Entry {
  id: string
  title: string
  author: Viewer
  topic: string | null
  createdAt: number
  excerpt: string
}

export interface Discussion extends Entry {
  kind: 'discussion'
  locked: boolean
  commentCount: number
  likeCount: number
  liked: boolean
}

export interface Article extends Entry {
  kind: 'article'
  canonicalUrl: string
}

export type FeedEntry = Discussion | Article

export interface Feed {
  items: FeedEntry[]
  next: string | null
  topics: {topic: string; count: number}[]
}

export interface Reply {
  id: string
  author: Viewer
  body: string
  createdAt: number
  likeCount: number
  liked: boolean
}

export interface Thread {
  post: Discussion & {body: string}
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
