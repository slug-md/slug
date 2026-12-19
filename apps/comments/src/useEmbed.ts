import {embedOrigin} from './embedOrigin'
import {useCallback, useEffect, useRef, useState} from 'react'
import {parseFrameParentMessage, type ArticleMetadata, type DiscussionMetadata} from '@slug/contract'

export function useEmbed() {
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

  return {metadata, postMetadata, postError}
}
