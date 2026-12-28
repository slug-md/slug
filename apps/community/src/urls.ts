import type {Viewer} from './model'

export function profileUrl(author: Viewer, cursor?: string | null) {
  const path = '/users/' + author.id + '/' + encodeURIComponent(author.login)
  return cursor ? path + '?cursor=' + encodeURIComponent(cursor) : path
}

export function commentUrl(permalink: string, id: string) {
  return permalink + '?comment=' + encodeURIComponent(id) + '#comment-' + encodeURIComponent(id)
}

export function postUrl(id: string, title: string) {
  const words = title
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)
  const slug = Array.from(words?.join('-') || 'post')
    .slice(0, 80)
    .join('')
    .replace(/-$/, '')
  return '/discussions/' + encodeURIComponent(id) + '/' + encodeURIComponent(slug)
}

export const topicUrl = (topic: string) => '/topics/' + encodeURIComponent(topic)

export function feedUrl({topic, ...filters}: Record<string, string | null>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
  return (topic ? topicUrl(topic) : '/') + (params.size ? '?' + params : '')
}
