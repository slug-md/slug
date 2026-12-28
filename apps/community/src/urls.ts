import type {Viewer} from './model'

export function profileUrl(author: Viewer, cursor?: string | null) {
  const path = '/users/' + author.id + '/' + encodeURIComponent(author.login)
  return cursor ? path + '?cursor=' + encodeURIComponent(cursor) : path
}

export function commentUrl(permalink: string, id: string) {
  return permalink + '?comment=' + encodeURIComponent(id) + '#comment-' + encodeURIComponent(id)
}

function entryUrl(type: 'discussions' | 'articles', id: string, title: string) {
  const words = title
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)
  const slug = Array.from(words?.join('-') || 'post')
    .slice(0, 80)
    .join('')
    .replace(/-$/, '')
  return '/' + type + '/' + encodeURIComponent(id) + '/' + encodeURIComponent(slug)
}

export const postUrl = (id: string, title: string) => entryUrl('discussions', id, title)
export const articleUrl = (id: string, title: string) => entryUrl('articles', id, title)

export const topicUrl = (topic: string) => '/topics/' + encodeURIComponent(topic)

export function feedUrl({topic, ...filters}: Record<string, string | null>) {
  const articles = !topic && filters.kind === 'article'
  if (articles) delete filters.kind
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
  return (topic ? topicUrl(topic) : articles ? '/articles' : '/') + (params.size ? '?' + params : '')
}
