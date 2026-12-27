import {encodePathSegment} from '@slug/contract'
import type {PageRecord} from '../build/types'
import {contentRouteKey, siteHref} from './href'
import {searchQuery} from './search-words'

export function searchablePage(page: PageRecord) {
  return !page.sectionIndex || Boolean(page.tree || page.projects?.length)
}

export function normalizeSearch(value: string) {
  return value.normalize('NFC').toLowerCase()
}

// The browser module is generated with the index. The npm package only types its Node API.
interface PagefindData {
  url: string
  content: string
  meta: {title: string}
  excerpt: string
  sub_results: PagefindSection[]
}

interface PagefindSection {
  anchor?: {element: string}
  title: string
  url: string
  excerpt: string
}

interface PagefindHit {
  id: string
  data: () => Promise<PagefindData>
}

type IndexedFilter = 'tag' | 'year' | 'folder'
export type FilterCounts = Partial<Record<IndexedFilter | 'type' | 'language', Map<string, number>>>

interface PagefindResponse {
  results: PagefindHit[]
  filters: Partial<Record<IndexedFilter, Record<string, number>>>
}

interface Pagefind {
  readonly missingChunk: boolean
  init: () => Promise<void>
  filters: () => Promise<Record<string, Record<string, number>>>
  search: (
    term: string | null,
    options: {filters: Record<string, string>; sort?: Record<string, string>},
  ) => Promise<PagefindResponse>
  destroy: () => Promise<void>
}

export interface SearchRequest {
  basePath: string
  section?: string
  query: string
  folder: string
  tag: string
  year: string
  sort?: string
  includeSections?: boolean
  countFilters?: readonly IndexedFilter[]
}

export interface SearchResult {
  path: string
  title: string
  matches: SearchMatch[]
}

export interface SearchMatch {
  href: string
  excerpt: string
  heading?: string
}

let client: Promise<Pagefind> | undefined
let attempt = 0
const filterIndexes = new WeakMap<Pagefind, Promise<string[]>>()

async function loadPagefind(basePath: string): Promise<Pagefind> {
  // An absolute URL keeps Vite from treating this generated public asset as a source module.
  const url = new URL(siteHref(basePath, '/__slug_search/pagefind.js'), window.location.origin)
  // Modules that fail to load can remain in the browser's module map. Retry with a fresh URL.
  if (attempt) url.searchParams.set('retry', String(attempt))
  const pagefind = await import(/* @vite-ignore */ url.href)
  // Keep index paths site-relative so they can also identify rows in a listing.
  const engine = pagefind.createInstance({
    baseUrl: '/',
    excerptLength: 24,
    excerptEllipsis: '…',
    // A retry can recover from a cached entry pointing to a previous deployment.
    metaCacheTag: attempt ? undefined : document.documentElement.dataset.searchCacheTag,
  })
  await engine.init()
  return {
    ...engine,
    get missingChunk() {
      return pagefind.missingChunk
    },
  }
}

function getPagefind(basePath: string) {
  if (!client) {
    client = loadPagefind(basePath).catch(error => {
      client = undefined
      attempt++
      throw error
    })
  }
  return client
}

// Focus and the first query can overlap. Share the pending work as well as
// the completed load, without retaining Pagefind's site-wide counts.
function loadFilterIndexes(engine: Pagefind) {
  let ready = filterIndexes.get(engine)
  if (!ready) {
    ready = engine.filters().then(Object.keys)
    filterIndexes.set(engine, ready)
    void ready.catch(() => filterIndexes.delete(engine))
  }
  return ready
}

// The worker notifies us before it returns a partial result for a missing chunk.
function checkIndex(engine: Pagefind) {
  if (engine.missingChunk) throw new Error('Missing Pagefind chunk')
}

async function ensureFilterIndexes(engine: Pagefind, keys: readonly IndexedFilter[]) {
  // Pagefind can resolve filters() with partial data after a failed download.
  // A second call reuses successful files and retries only the missing ones.
  const preload = filterIndexes.get(engine)
  if (preload) {
    const loaded = await preload
    checkIndex(engine)
    if (keys.every(key => loaded.includes(key))) return
    if (filterIndexes.get(engine) === preload) filterIndexes.delete(engine)
  }
  const loaded = await loadFilterIndexes(engine)
  if (!keys.every(key => loaded.includes(key))) throw new Error('Missing Pagefind filter index')
}

export async function preloadPagefind(basePath: string, section?: string) {
  try {
    const engine = await getPagefind(basePath)
    if (section) await loadFilterIndexes(engine)
  } catch {
    // A failed preload is silent. The next query retries the failed step.
  }
}

const markTags = /<\/?mark>/g
// Pagefind puts each matching word in a separate mark, and inserts punctuation
// at block boundaries. Never join words across those boundaries.
const markedRuns = /(?:<mark>[^<]*[\p{L}\p{M}\p{N}]<\/mark>\s*)*<mark>[^<]*<\/mark>/gu

// Keep Pagefind's original spelling and punctuation inside a match, but drop
// punctuation added around it (including periods at block boundaries).
function matchedText(markup: string) {
  return markup
    .replace(markTags, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '')
}

// Pagefind returns sections in document order. Prefer the whole phrase, then
// coverage of distinct query words, then adjoining matches over isolated ones.
export function rankedSections(sections: PagefindSection[], query: string) {
  const phrase = normalizeSearch(query)
    .replace(/^"(.+)"$/, '$1')
    .replace(/\s+/g, ' ')
  const terms = new Set(phrase.split(' '))
  const ranked = sections.map(section => {
    const found = new Set<string>()
    let longest = 0
    let start = 0
    for (const run of section.excerpt.matchAll(markedRuns)) {
      const text = normalizeSearch(matchedText(run[0])).replace(/\s+/g, ' ')
      if (text === phrase) return {match: focus(section, run.index), exact: true, coverage: terms.size, longest: 0}
      const words = text.split(' ')
      for (const word of words) if (terms.has(word)) found.add(word)
      if (words.length > longest) {
        start = run.index
        longest = words.length
      }
    }
    return {match: focus(section, start), exact: false, coverage: found.size, longest}
  })
  return ranked.sort((a, b) => Number(b.exact) - Number(a.exact) || b.coverage - a.coverage || b.longest - a.longest)
}

// Both the visible snippet and Text Fragment start from the first highlighted run.
function focus(section: PagefindSection, start: number) {
  if (!start) return section
  const {excerpt} = section
  return {...section, excerpt: excerpt.slice(0, start).replace(markTags, '') + excerpt.slice(start)}
}

export function textFragment(excerpt: string, content = '') {
  const [match] = excerpt.matchAll(markedRuns)
  if (!match) return ''
  const text = matchedText(match[0])
  if (!text || text.length > 200) return ''
  const encoded = encodeURIComponent(text).replaceAll('-', '%2D')
  // Browsers search the whole document, including the sidebar and SVG labels
  // that Pagefind never sees. Disambiguate single words and repeated phrases.
  if (text.includes(' ')) {
    const body = normalizeSearch(content)
    const needle = normalizeSearch(text)
    if (body.indexOf(needle) === body.lastIndexOf(needle)) return ':~:text=' + encoded
  }
  const before = excerpt.slice(0, match.index)
  const after = excerpt.slice(match.index + match[0].length).replace(markTags, '')
  // Only plain neighboring words within the same sentence are safe context.
  const prefix = before.match(/(?:^|\s)([\p{L}\p{M}\p{N}]{1,32}(?:\s+[\p{L}\p{M}\p{N}]{1,32})?)\s+$/u)?.[1]
  const suffix =
    /[\p{L}\p{M}\p{N}]<\/mark>$/u.test(match[0]) &&
    after.match(/^\s+([\p{L}\p{M}\p{N}]{1,32}(?:\s+[\p{L}\p{M}\p{N}]{1,32})?)(?=[\s.,!?;:]|$)/u)?.[1]
  return (
    ':~:text=' +
    (prefix ? encodeURIComponent(prefix) + '-,' : '') +
    encoded +
    (suffix ? ',-' + encodeURIComponent(suffix) : '')
  )
}

async function result(
  hit: PagefindHit,
  phrase: PagefindHit | undefined,
  {section, basePath, query, includeSections}: SearchRequest,
): Promise<SearchResult> {
  const data = await hit.data()
  const path = data.url
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    (section && !path.startsWith('/' + encodePathSegment(section) + '/')) ||
    !contentRouteKey(path.slice(1).replace(/\/$/, '').split('/'))
  ) {
    throw new Error('Invalid search result path')
  }
  const ranked = rankedSections(data.sub_results, query)
  // Even quoted matches can be stemmed. Check every ordinary section for
  // literal wording first. For a long section Pagefind's phrase excerpt can
  // locate a match outside the ordinary 24-word window in the cached page.
  if (phrase && !ranked[0]?.exact) {
    const [focused] = rankedSections((await phrase.data()).sub_results, query)
    if (focused) ranked.unshift(focused)
  }
  // The phrase lookup can supply a better excerpt for the same heading.
  // Coalesce unanchored text and the page's H1 into a single introduction.
  const matches = new Map<string, SearchMatch>()
  for (const {match} of ranked) {
    const heading = match.anchor && /^h[2-6]$/i.test(match.anchor.element) && match.url.startsWith(path + '#')
    const target = heading ? match.url : path
    if (matches.has(target)) continue
    matches.set(target, sectionMatch(data, match.excerpt, target, heading ? match.title : undefined, query, basePath))
    if (!includeSections) break
  }
  if (!matches.size) matches.set(path, sectionMatch(data, data.excerpt, path, undefined, query, basePath))
  return {path, title: data.meta.title, matches: [...matches.values()]}
}

function sectionMatch(
  data: PagefindData,
  excerpt: string,
  target: string,
  heading: string | undefined,
  query: string,
  basePath: string,
): SearchMatch {
  // A word indexed through the mixed-language keywords can still occur verbatim
  // in the excerpt, even though Pagefind reports only a metadata match.
  if (query && !excerpt.includes('<mark>')) {
    excerpt = excerpt.replace(query, word => '<mark>' + word + '</mark>')
  }
  const fragment = query && textFragment(excerpt, data.content)
  const href = target + (fragment && !heading ? '#' : '') + fragment
  // Pagefind flattens heading boundaries into sentences. Keep a matched
  // heading, but avoid repeating an unmarked title in the two-line snippet.
  const prefix = (heading ?? data.meta.title) + '. '
  return {
    href: siteHref(basePath, href),
    excerpt: excerpt.startsWith(prefix) ? excerpt.slice(prefix.length) : excerpt,
    heading,
  }
}

// Leave Pagefind's relevance ranking intact unless the reader picked a specific order.
function resultOrder(sort?: string): Record<string, string> | undefined {
  switch (sort) {
    case 'newest':
      return {published: 'desc'}
    case 'name':
      return {name: 'asc'}
    case 'updated':
      return {updated: 'desc'}
    case 'oldest':
      return {published: 'asc'}
  }
}

async function countMatches(
  engine: Pagefind,
  term: string | null,
  filters: Record<string, string>,
  keys: readonly IndexedFilter[],
  matches: Promise<PagefindResponse>,
) {
  const counts: FilterCounts = {}
  await Promise.all(
    keys.map(async key => {
      // Pagefind's totalFilters drops the section and every other filter too.
      // Reuse the main search unless this menu has a selection to leave out.
      let pool = matches
      if (filters[key]) {
        const others = {...filters}
        delete others[key]
        pool = engine.search(term, {filters: others})
      }
      const result = await pool
      const values = new Map(Object.entries(result.filters[key] ?? {}))
      values.set('', result.results.length)
      counts[key] = values
    }),
  )
  return counts
}

async function searchIndex(engine: Pagefind, request: SearchRequest) {
  const {section, query, folder, tag, year, sort, countFilters = []} = request
  const filters: Record<string, string> = {}
  if (section) filters.section = section
  if (folder) filters.folder = folder
  if (tag) filters.tag = tag
  if (year) filters.year = year
  if (countFilters.length) await ensureFilterIndexes(engine, countFilters)
  const options = {filters, sort: resultOrder(sort)}
  // Keep the reader's original spacing for phrase detection and excerpts.
  // Only the index lookup needs word boundaries inserted for mixed scripts.
  const term = searchQuery(query) || null
  const matches = engine.search(term, options)
  // A quoted search finds consecutive words even when the page-wide snippet
  // favors scattered matches. Keep the ordinary search for recall and ordering.
  const [broad, phrase, filterCounts] = await Promise.all([
    matches,
    !query.includes('"') && /\S\s+\S/.test(query) ? engine.search('"' + term + '"', options) : undefined,
    countMatches(engine, term, filters, countFilters, matches),
  ])
  const phrases = new Map(phrase?.results.map(hit => [hit.id, hit]))
  let results = broad.results
  if (!options.sort && phrases.size) {
    results = [...results.filter(hit => phrases.has(hit.id)), ...results.filter(hit => !phrases.has(hit.id))]
  }
  // Fetch just the visible excerpts. Pagefind returns lazy handles for all matching documents.
  return {
    engine,
    count: results.length,
    filterCounts,
    load: (offset: number, size: number) =>
      Promise.all(results.slice(offset, offset + size).map(item => result(item, phrases.get(item.id), request))),
  }
}

export function createSearch(request: SearchRequest, batchSize: number, signal: AbortSignal) {
  let matches: Awaited<ReturnType<typeof searchIndex>> | undefined
  let hits: SearchResult[] = []

  return async function loadMore() {
    const limit = hits.length + batchSize
    for (let retried = false; ; retried = true) {
      const active = getPagefind(request.basePath)
      const engine = await active
      if (signal.aborted) return
      try {
        checkIndex(engine)
        if (matches?.engine !== engine) {
          // Rebuild the entire visible range after a deploy. Ordering, counts and
          // lazy result handles all belong to one version of the index.
          matches = await searchIndex(engine, request)
          hits = []
        }
        if (signal.aborted) return
        checkIndex(engine)
        const batch = await matches.load(hits.length, limit - hits.length)
        checkIndex(engine)
        hits = hits.concat(batch)
        return {hits, count: matches.count, filterCounts: matches.filterCounts}
      } catch (error) {
        // Concurrent searches can share a failed worker. Only the first failure
        // retires it, so all retries share a single fresh entry request.
        if (client === active) {
          client = undefined
          attempt++
          void engine.destroy().catch(() => {})
        }
        if (!engine.missingChunk || retried || signal.aborted) throw error
      }
    }
  }
}
