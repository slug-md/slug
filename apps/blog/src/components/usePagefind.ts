import {startTransition, useEffect, useMemo, useState} from 'react'
import {createSearch, preloadPagefind, type FilterCounts, type SearchRequest, type SearchResult} from '../lib/search'

const batchSize = 10

interface Response {
  request: SearchRequest
  hits: SearchResult[]
  count: number
  filterCounts?: FilterCounts
  failed?: boolean
  more?: () => void
}

// Focus can prepare the engine, but only a text query or docs folder needs results.
export function usePagefind(
  basePath: string,
  section: string | undefined,
  text: string,
  {
    folder = '',
    tag = '',
    year = '',
    sort,
    includeSections,
    countFilters,
  }: Partial<Pick<SearchRequest, 'folder' | 'tag' | 'year' | 'sort' | 'includeSections' | 'countFilters'>>,
) {
  const query = text.trim().normalize('NFC')
  const request = useMemo(
    () =>
      query || folder ? {basePath, section, query, folder, tag, year, sort, includeSections, countFilters} : undefined,
    [basePath, section, query, folder, tag, year, sort, includeSections, countFilters],
  )
  const [attempt, setAttempt] = useState(0)
  const [response, setResponse] = useState<Response>()
  // Keep the last completed page through the debounce and the asynchronous index lookup.
  // Clearing search ends that session immediately, including its pending Enter and pagination.
  if (!request && response) setResponse(undefined)
  const loading = Boolean(request && response?.request !== request)

  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const {signal} = controller
    const loadMore = createSearch(request, batchSize, signal)
    const fail = () => {
      if (!signal.aborted) setResponse({request, hits: [], count: 0, failed: true})
    }

    const next = async () => {
      const page = await loadMore()
      if (!page || signal.aborted) return
      const more = () => {
        setResponse({request, ...page})
        void next().catch(fail)
      }
      startTransition(() => {
        setResponse({request, ...page, more: page.hits.length < page.count ? more : undefined})
      })
    }
    const timer = setTimeout(() => void next().catch(fail), 120)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [request, attempt])

  const retry =
    !loading && response?.failed
      ? () => {
          setResponse(undefined)
          setAttempt(n => n + 1)
        }
      : undefined
  return {
    preload: () => void preloadPagefind(basePath, section),
    response: request && !response?.failed ? response : undefined,
    loading,
    retry,
    more: loading ? undefined : response?.more,
  }
}
