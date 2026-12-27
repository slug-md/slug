import type {ProjectEntry} from '../build/projects'
import type {ArticleSummary} from '../build/types'
import {normalizeSearch} from './search'

type ProjectType = 'repositories' | 'forks' | 'pages' | 'external' | 'demo'
type SearchablePost = Pick<
  ArticleSummary,
  'title' | 'description' | 'author' | 'stem' | 'tags' | 'publishedLocalDate' | 'publishedAt' | 'modifiedAt'
>

export interface ListingEntry {
  title: string
  text: string
  types?: ProjectType[]
  language?: string
  stars?: number
  tags?: string[]
  year?: string
  published?: number
  updated?: number
}

// Only send searchable metadata alongside the rendered rows, never the article bodies.
export function listingEntry(item: SearchablePost | ProjectEntry): ListingEntry {
  const {title, description} = item
  if ('publishedAt' in item) {
    return {
      title,
      text: normalizeSearch([title, description, item.author, item.stem, ...item.tags].join(' ')),
      tags: item.tags,
      year: item.publishedLocalDate.slice(0, 4),
      published: Date.parse(item.publishedAt),
      updated: Date.parse(item.modifiedAt),
    }
  }

  const {repository, href, demo} = item
  const language = repository?.primaryLanguage?.name
  const updated = repository && Date.parse(repository.updatedAt)
  // An authored case study can also have a repository and a live demo.
  const types: ProjectType[] = []
  if (repository) types.push('repositories')
  if (repository?.isFork) types.push('forks')
  if (href.startsWith('/')) types.push('pages')
  else if (href !== repository?.url) types.push('external')
  if (demo) types.push('demo')
  return {
    title,
    text: normalizeSearch([title, description, repository?.name, language, ...(repository?.topics ?? [])].join(' ')),
    types,
    language,
    tags: repository?.topics,
    stars: repository?.stargazerCount,
    updated: Number.isFinite(updated) ? updated : undefined,
  }
}

export type MenuKey = 'type' | 'language' | 'tag' | 'year' | 'sort'
type ListingFilters = Record<MenuKey | 'query', string>
export const defaultFilters: ListingFilters = {query: '', type: '', language: '', tag: '', year: '', sort: ''}

function countRow(counts: Map<string, number>, values?: string | string[]) {
  // All includes rows without a value and counts multi-tagged rows only once.
  counts.set('', (counts.get('') ?? 0) + 1)
  if (!values) return
  for (const value of typeof values === 'string' ? [values] : new Set(values)) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
}

export function filterListing<T extends ListingEntry>(items: T[], filters: ListingFilters, lang?: string) {
  const {query, type, language, tag, year, sort} = filters
  const terms = normalizeSearch(query).match(/\S+/g) ?? []
  const counts = {
    type: new Map<string, number>(),
    language: new Map<string, number>(),
    tag: new Map<string, number>(),
    year: new Map<string, number>(),
  }
  const results = items.filter(item => {
    if (!terms.every(term => item.text.includes(term))) return false
    const byType = !type || item.types?.some(value => value === type)
    const byLanguage = !language || item.language === language
    const byTag = !tag || item.tags?.includes(tag)
    const byYear = !year || item.year === year

    // Each menu replaces its own selection and keeps every other constraint.
    if (byLanguage && byTag && byYear) countRow(counts.type, item.types)
    if (byType && byTag && byYear) countRow(counts.language, item.language)
    if (byType && byLanguage && byYear) countRow(counts.tag, item.tags)
    if (byType && byLanguage && byTag) countRow(counts.year, item.year)
    return byType && byLanguage && byTag && byYear
  })
  return {results: sortListing(results, sort, lang), counts}
}

function sortListing<T extends ListingEntry>(results: T[], sort: string, lang?: string): T[] {
  // Sort the filtered copy. Ties and projects without repository data retain their authored order.
  switch (sort) {
    case 'name': {
      const collator = new Intl.Collator(lang, {numeric: true, sensitivity: 'base'})
      return results.sort((a, b) => collator.compare(a.title, b.title))
    }
    case 'stars':
      return results.sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1))
    case 'updated':
      return results.sort((a, b) => (b.updated ?? Number.MIN_SAFE_INTEGER) - (a.updated ?? Number.MIN_SAFE_INTEGER))
    case 'oldest':
      return results.sort((a, b) => (a.published ?? 0) - (b.published ?? 0))
    default:
      return results
  }
}
