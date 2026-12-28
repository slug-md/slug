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
export const loginUrl = (post?: string, create = false, reader?: string) =>
  reader
    ? '/auth/login?' + new URLSearchParams({community: '1', reader})
    : '/auth/login?community=1' + (post ? '&post=' + encodeURIComponent(post) : create ? '&new=1' : '')
