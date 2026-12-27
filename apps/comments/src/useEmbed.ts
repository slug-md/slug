import {embedOrigin} from './embedOrigin'
import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {
  isInterfaceLanguage,
  type InterfaceLanguage,
  parseFrameParentMessage,
  type ArticleMetadata,
  type DiscussionMetadata,
} from '@slug/contract'

// The Worker serves a static thread page. Its URL is fixed for the lifetime of the page.
const subscribe = () => () => {}
function threadLanguage(): InterfaceLanguage {
  const lang = new URLSearchParams(location.search).get('lang')
  return isInterfaceLanguage(lang) ? lang : 'en'
}

export function useEmbed() {
  const initial = useSyncExternalStore(subscribe, threadLanguage, () => 'en' as const)
  const [language, setLanguage] = useState<InterfaceLanguage>()
  const [metadata, setMetadata] = useState<ArticleMetadata>()
  const targetRef = useRef<{parent: Window; origin: string} | null>(null)

  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.get('embed') !== '1' || window.parent === window) return
    document.documentElement.dataset.embed = 'true'
    let origin: string
    try {
      origin = embedOrigin(url, url.searchParams.get('article') ?? '', document.referrer)
    } catch {
      return
    }
    const parent = window.parent
    targetRef.current = {parent, origin}
    function receive(event: MessageEvent) {
      if (event.source !== parent || event.origin !== origin) return
      const message = parseFrameParentMessage(event.data)
      if (message?.type === 'article') setMetadata(message.metadata)
      if (message?.type === 'language') {
        setLanguage(message.language)
        // A newly hydrated parent may have missed the first resize.
        postHeight()
      }
      if (message?.type === 'theme') document.documentElement.dataset.colorMode = message.theme
    }
    const postHeight = () =>
      parent.postMessage({v: 1, type: 'resize', height: document.body.getBoundingClientRect().height}, origin)
    window.addEventListener('message', receive)
    parent.postMessage({v: 1, type: 'ready'}, origin)
    postHeight()
    const resize = new ResizeObserver(postHeight)
    resize.observe(document.body)
    return () => {
      targetRef.current = null
      resize.disconnect()
      window.removeEventListener('message', receive)
    }
  }, [])

  const postMetadata = useCallback((discussion: DiscussionMetadata) => {
    const target = targetRef.current
    if (!target) return
    target.parent.postMessage({v: 1, type: 'metadata', discussion}, target.origin)
  }, [])

  const postError = useCallback((message: string) => {
    const target = targetRef.current
    const trimmed = message.trim()
    if (!target || !trimmed) return
    target.parent.postMessage({v: 1, type: 'error', message: trimmed.slice(0, 500)}, target.origin)
  }, [])

  return {language: language ?? initial, metadata, postMetadata, postError}
}
