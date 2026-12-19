'use client'
import {type CSSProperties, useEffect, useRef, useState} from 'react'
import {
  parseFrameChildMessage,
  type CommentInputPosition,
  type CommentSortOrder,
  type DiscussionMetadata,
} from '@slug/contract'
import styles from './CommentEmbed.module.css'

export function CommentEmbed({
  origin,
  owner,
  repo,
  article,
  category,
  title,
  description,
  inputPosition,
  defaultCommentOrder,
  onMetadata,
  onError,
}: {
  origin: string
  owner: string
  repo: string
  article: string
  category?: string
  title: string
  description: string
  inputPosition?: CommentInputPosition
  defaultCommentOrder?: CommentSortOrder
  onMetadata?: (discussion: DiscussionMetadata) => void
  onError?: (message: string) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const onMetadataRef = useRef(onMetadata)
  const onErrorRef = useRef(onError)
  useEffect(() => {
    onMetadataRef.current = onMetadata
    onErrorRef.current = onError
  }, [onMetadata, onError])

  const [height, setHeight] = useState(320)
  const [ready, setReady] = useState(false)
  const thread = new URL('/thread/', origin)
  thread.search = new URLSearchParams({owner, repo, article}).toString()
  if (category) thread.searchParams.set('category', category)
  if (inputPosition === 'top') thread.searchParams.set('inputPosition', 'top')
  if (defaultCommentOrder === 'newest') thread.searchParams.set('order', 'newest')
  useEffect(() => {
    let synced = false
    const media = matchMedia('(prefers-color-scheme: dark)')
    function syncTheme() {
      frame.current?.contentWindow?.postMessage({v: 1, type: 'article', metadata: {title, description}}, origin)
      const mode = document.documentElement.dataset.colorMode
      const theme = mode === 'dark' || (mode !== 'light' && media.matches) ? 'dark' : 'light'
      frame.current?.contentWindow?.postMessage({v: 1, type: 'theme', theme}, origin)
    }
    function markReady() {
      setReady(true)
      if (!synced) {
        synced = true
        syncTheme()
      }
    }
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return
      const message = parseFrameChildMessage(event.data)
      if (message?.type === 'resize') {
        setHeight(message.height)
        markReady()
      }
      if (message?.type === 'ready') {
        synced = true
        setReady(true)
        syncTheme()
      }
      if (message?.type === 'metadata') {
        onMetadataRef.current?.(message.discussion)
      }
      if (message?.type === 'error') {
        onErrorRef.current?.(message.message)
      }
    }
    const observer = new MutationObserver(syncTheme)
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-color-mode']})
    media.addEventListener('change', syncTheme)
    window.addEventListener('message', receive)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', syncTheme)
      window.removeEventListener('message', receive)
    }
  }, [origin, title, description])
  return (
    <section aria-label="Comments" className={styles.widget}>
      <iframe
        ref={frame}
        className={styles.frame}
        title="Comments"
        loading="lazy"
        allow="clipboard-write"
        src={thread.href + '&embed=1'}
        style={{'--comment-frame-height': `${height}px`} as CSSProperties}
      />
      <a className={styles.fallbackLink} hidden={ready} href={thread.href}>
        Open the discussion
      </a>
    </section>
  )
}
