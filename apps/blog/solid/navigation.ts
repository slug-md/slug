import type {useNavigate} from '@solidjs/router'
import {normalizeNavRoute} from '../src/lib/href'
import type {Boot, Page} from './data'

// A route file belongs to one immutable publication and one client bundle.
// Do not mix data from a new deployment with the old shell.
export function pageStore(boot: Boot) {
  const base = boot.site.site.encodedBasePath
  const pathKey = (url: string) => normalizeNavRoute(url, base)
  const cache = new Map<string, Page | Promise<Page>>()
  const initialPath = typeof window === 'undefined' ? boot.initial.path : window.location.pathname
  cache.set(pathKey(initialPath), boot.initial)
  function remember(key: string, entry: Page | Promise<Page>) {
    cache.delete(key)
    if (cache.size >= 12) cache.delete(cache.keys().next().value!)
    cache.set(key, entry)
  }
  function read(url: string, speculative = false) {
    const key = pathKey(url)
    const hit = cache.get(key)
    if (hit) {
      // Browsing history takes precedence over speculative links.
      if (!speculative) remember(key, hit)
      return hit
    }
    const path = base + (key === '/' ? '/index' : key) + '.txt'
    const request = fetch(path, {priority: speculative ? 'low' : 'auto'})
      .then(async response => {
        if (!response.ok) throw new Error('Unavailable page')
        const {page, version} = (await response.json()) as {page: Page; version: string}
        if (version !== boot.version || pathKey(page.path) !== key) throw new Error('Publication changed')
        if (cache.get(key) === request) cache.set(key, page)
        return page
      })
      .catch(error => {
        if (cache.get(key) === request) cache.delete(key)
        throw error
      })
    remember(key, request)
    return request
  }
  async function readActivity(path: string, count: number) {
    const page = await read(path)
    const {content} = page
    if (content.kind === 'home' && Array.isArray(content.posts) && content.posts.length === count) return content.posts
    // A bad response must not poison the Retry button.
    const key = pathKey(path)
    if (cache.get(key) === page) cache.delete(key)
    throw new Error('Invalid activity continuation')
  }
  function warm(path: string) {
    if (cache.has(pathKey(path)) || !canPrefetch()) return false
    // The reader might join this promise. Only the navigation may redirect
    // on failure, and a failed guess must leave the next read free to retry.
    void Promise.resolve(read(path, true)).catch(() => {})
    return true
  }
  // Loading many batches or hovering over articles can displace the active
  // page. Retain the page we just left for Back within the same cache limit.
  return {read, readActivity, warm, leave: (page: Page) => remember(pathKey(page.path), page)}
}

function canPrefetch() {
  const {connection} = navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}
  return (
    !document.hidden &&
    navigator.onLine &&
    !connection?.saveData &&
    !['slow-2g', '2g'].includes(connection?.effectiveType ?? '')
  )
}

function target(node: EventTarget | null, base: string) {
  const link = node instanceof Element ? node.closest<HTMLAnchorElement>('a[href]') : null
  if (
    !link ||
    !(link instanceof HTMLAnchorElement) ||
    link.hasAttribute('download') ||
    link.relList.contains('external') ||
    (link.target && link.target !== '_self')
  )
    return
  if (link.closest('.markdown-body') && !link.hasAttribute('data-slug-page')) return
  const url = new URL(link.href)
  if (
    url.origin !== location.origin ||
    !url.pathname.startsWith(base + '/') ||
    url.pathname.startsWith('//') ||
    url.hash.includes(':~:text=')
  )
    return
  if (
    url.pathname === location.pathname &&
    url.search === location.search &&
    (url.hash || link.getAttribute('href')?.startsWith('#'))
  )
    return
  return url
}

export type Store = ReturnType<typeof pageStore>

// The activity button can warm a continuation like a link, but activating
// it never changes the current route.
function prefetchPath(node: EventTarget | null, base: string) {
  if (node instanceof HTMLButtonElement && node.matches('[data-archive-timeline] [data-load-more]'))
    return node.dataset.nextPath
  return target(node, base)?.pathname
}

function primary(event: MouseEvent) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey
  )
}

export function bindNavigation(base: string, store: Store, navigate: ReturnType<typeof useNavigate>) {
  const controller = new AbortController()
  const {signal} = controller
  let timer = 0
  function cancel() {
    window.clearTimeout(timer)
  }
  function intent(event: Event, dwell = 80) {
    cancel()
    const path = prefetchPath(event.target, base)
    if (path) timer = window.setTimeout(() => store.warm(path), dwell)
  }
  document.addEventListener(
    'click',
    event => {
      cancel()
      if (!primary(event)) return
      const url = target(event.target, base)
      if (!url) return
      event.preventDefault()
      navigate(url.pathname + url.search + url.hash, {resolve: false})
    },
    {signal},
  )
  document.addEventListener(
    'pointerover',
    event => {
      if (event.pointerType !== 'touch') intent(event)
    },
    {signal},
  )
  document.addEventListener('focusin', event => intent(event), {signal})
  // A short press helps on a cold link. Give a swipe time to cancel it.
  document.addEventListener(
    'pointerdown',
    event => {
      if (event.isPrimary && primary(event)) intent(event, event.pointerType === 'touch' ? 35 : 0)
    },
    {signal},
  )
  for (const type of ['pointerout', 'pointercancel', 'focusout']) document.addEventListener(type, cancel, {signal})
  return () => {
    cancel()
    controller.abort()
  }
}

// Share a single budget across scrolling, filtering and translation changes.
// Only a new, committed view resets it. A tap reuses an in-flight read.
export function prefetchVisible(sizes: Record<string, number>, base: string, store: Store, signal: AbortSignal) {
  let remaining = 48 * 1024
  let firstPaint = navigator.maxTouchPoints > 0
  const attempted = new Set<string>()
  const visible = new Set<Element>()
  let next: string | undefined
  let timer = 0
  function flush(one = false) {
    if (signal.aborted || !remaining || !canPrefetch()) return
    for (const link of visible) {
      if (!link.isConnected || link.closest('[aria-hidden="true"]')) continue
      const path = prefetchPath(link, base)
      if (!path || !sizes[path] || sizes[path] > remaining || attempted.has(path)) continue
      // Reserve the final request for Next until it comes into view. Keep
      // the first visible article eligible even when the two won't both fit.
      if (
        next &&
        path !== next &&
        sizes[next] <= remaining &&
        !attempted.has(next) &&
        attempted.size &&
        (attempted.size === 2 || remaining - sizes[path] < sizes[next])
      )
        continue
      if (!store.warm(path)) continue
      attempted.add(path)
      remaining -= sizes[path]
      if (attempted.size === 3 || !remaining) {
        stop()
        return
      }
      if (one) return
    }
  }
  function pause(event: PointerEvent) {
    // Don't start neighboring requests while the reader is pressing a link.
    if (prefetchPath(event.target, base)) window.clearTimeout(timer)
  }
  function schedule() {
    window.clearTimeout(timer)
    if (remaining && visible.size && canPrefetch()) timer = window.setTimeout(flush, 80)
  }
  const observer = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (entry.intersectionRatio >= 0.5) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      // On touch screens the first tap has no hover lead time. Start just one
      // title on first paint. Let the rest settle, especially during a fling.
      if (firstPaint) {
        firstPaint = false
        flush(true)
      }
      schedule()
    },
    {threshold: 0.5},
  )
  function watch() {
    if (signal.aborted || !remaining) return
    observer.disconnect()
    visible.clear()
    next = prefetchPath(document.querySelector('[data-pagination] a[rel=next], [data-load-more]'), base)
    for (const link of document.querySelectorAll(
      '[data-post-row] h2 a, [data-archive-timeline] a, a[data-nav-tab], [data-pagination] a[rel=next], [data-load-more]',
    ))
      observer.observe(link)
  }
  // Search, language and calendar changes can replace links in-place.
  const changes = new MutationObserver(watch)
  const region = document.querySelector('[data-route="posts-index"], [data-archive-timeline]')
  if (region) changes.observe(region, {childList: true, subtree: true, attributeFilter: ['href', 'data-next-path']})
  function stop() {
    remaining = 0
    window.clearTimeout(timer)
    observer.disconnect()
    changes.disconnect()
    document.removeEventListener('visibilitychange', schedule)
    document.removeEventListener('pointerdown', pause)
    document.removeEventListener('pointercancel', schedule)
  }
  signal.addEventListener('abort', stop, {once: true})
  document.addEventListener('visibilitychange', schedule)
  document.addEventListener('pointerdown', pause)
  document.addEventListener('pointercancel', schedule)
  watch()
}
