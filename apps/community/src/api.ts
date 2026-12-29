import type {Viewer} from './model'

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

export async function request<T>(url: string, data?: object): Promise<T> {
  const response = await fetch(
    url,
    data && {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(data),
    },
  )
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Request failed. Try again.')
  return result
}

export const endpoint = (id: string) => '/api/posts/' + encodeURIComponent(id)

export interface LoginTarget {
  post?: string
  create?: boolean
  reader?: string
  profile?: number
  following?: boolean
  bookmarks?: boolean
  topics?: boolean
  topic?: string
}

export function loginUrl({post, create, reader, profile, following, bookmarks, topics, topic}: LoginTarget = {}) {
  const params = new URLSearchParams({community: '1'})
  if (reader) params.set('reader', reader)
  else if (profile) params.set('profile', String(profile))
  else if (following) params.set('following', '1')
  else if (bookmarks) params.set('bookmarks', '1')
  else if (topic) {
    params.set('topic', topic)
    if (create) params.set('new', '1')
  } else if (topics) params.set('topics', '1')
  else if (post) params.set('post', post)
  else if (create) params.set('new', '1')
  return '/auth/login?' + params
}
