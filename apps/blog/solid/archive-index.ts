import type {Pagination} from './data'

// These are requested only when filters need results beyond the static page.
// Never combine another deployment's index with this view.
export async function archiveIndex<T>(page: Pagination, name: string, signal: AbortSignal): Promise<T[]> {
  const response = await fetch(page.directory + '/' + name + '.json?v=' + page.version, {signal})
  if (!response.ok) throw new Error('Unavailable archive')
  const {version, items} = await response.json()
  if (version !== page.version || !Array.isArray(items)) throw new Error('Publication changed')
  return items
}
