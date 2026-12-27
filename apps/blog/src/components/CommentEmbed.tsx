'use client'
import {type CSSProperties, useEffect, useRef, useState} from 'react'
import {
  parseFrameChildMessage,
  type CommentInputPosition,
  type CommentSortOrder,
  type DiscussionMetadata,
} from '@slug/contract'
import {useLanguage} from './LanguageProvider'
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
  const {locale, messages} = useLanguage()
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
  // Language changes must never reload the frame and discard a pending comment.
  const frameUrl = thread.href + '&embed=1'
  if (locale !== 'en') thread.searchParams.set('lang', locale)
  useEffect(() => {
    let synced = false
    const media = matchMedia('(prefers-color-scheme: dark)')
    function syncTheme() {
      const mode = document.documentElement.dataset.colorMode
      const theme = mode === 'dark' || (mode !== 'light' && media.matches) ? 'dark' : 'light'
      frame.current?.contentWindow?.postMessage({v: 1, type: 'theme', theme}, origin)
    }
    function syncFrame() {
      synced = true
      const target = frame.current?.contentWindow
      target?.postMessage({v: 1, type: 'language', language: locale}, origin)
      target?.postMessage({v: 1, type: 'article', metadata: {title, description}}, origin)
      syncTheme()
    }
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return
      const message = parseFrameChildMessage(event.data)
      if (message?.type === 'resize') {
        setHeight(message.height)
        setReady(true)
        if (!synced) syncFrame()
      }
      if (message?.type === 'ready') {
        setReady(true)
        syncFrame()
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
    // A fast cross-origin iframe can send ready before the static page hydrates.
    // Its contentDocument becomes null once it leaves the initial about:blank.
    if (frame.current?.contentDocument?.URL !== 'about:blank') syncFrame()
    return () => {
      observer.disconnect()
      media.removeEventListener('change', syncTheme)
      window.removeEventListener('message', receive)
    }
  }, [origin, title, description, locale])
  return (
    <section aria-label={messages.controls.comments} className={styles.widget}>
      <iframe
        ref={frame}
        data-comment-embed="true"
        className={styles.frame}
        title={messages.controls.comments}
        loading="lazy"
        allow="clipboard-write"
        src={frameUrl}
        style={{'--comment-frame-height': `${height}px`} as CSSProperties}
      />
      <a className={styles.fallbackLink} hidden={ready} href={thread.href}>
        {messages.controls.openDiscussion}
      </a>
    </section>
  )
}
