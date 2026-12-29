import {createEffect, createMemo, createSignal} from 'solid-js'
import {
  createSearch,
  preloadPagefind,
  type FilterCounts,
  type SearchRequest,
  type SearchResult,
} from '../src/lib/search'

interface Response {
  request: SearchRequest
  hits: SearchResult[]
  count: number
  filterCounts?: FilterCounts
  failed?: boolean
  more?: () => void
}

// One search session per listing, tree or dialog. Keep completed hits visible while
// typing, but discard an obsolete request before it can overwrite newer results.
export function usePagefind(options: () => Pick<SearchRequest, 'basePath' | 'query'> & Partial<SearchRequest>) {
  const [attempt, setAttempt] = createSignal(0)
  const [response, setResponse] = createSignal<Response>()
  const request = createMemo(() => {
    attempt()
    const params = options()
    const query = params.query.trim().normalize('NFC')
    if (query || params.folder) return {tag: '', year: '', folder: '', ...params, query}
  })
  createEffect(request, req => {
    if (!req) {
      setResponse(undefined)
      return
    }
    const controller = new AbortController()
    const {signal} = controller
    const load = createSearch(req, 10, signal)
    async function next() {
      try {
        const page = await load()
        if (!page || signal.aborted) return
        const more = () => {
          setResponse({request: req!, ...page})
          void next()
        }
        setResponse({request: req!, ...page, more: page.hits.length < page.count ? more : undefined})
      } catch {
        if (!signal.aborted) setResponse({request: req!, hits: [], count: 0, failed: true})
      }
    }
    const timer = setTimeout(() => void next(), 120)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  })

  const loading = () => Boolean(request() && response()?.request !== request())
  const retry = () => {
    setResponse(undefined)
    setAttempt(n => n + 1)
  }
  return {
    preload: () => void preloadPagefind(options().basePath, options().section),
    get response() {
      return request() && !response()?.failed ? response() : undefined
    },
    get loading() {
      return loading()
    },
    get retry() {
      return request() && !loading() && response()?.failed ? retry : undefined
    },
    get more() {
      return request() && !loading() ? response()?.more : undefined
    },
  }
}
