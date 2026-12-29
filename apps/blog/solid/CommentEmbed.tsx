import {createEffect, createSignal} from 'solid-js'
import {
  parseFrameChildMessage,
  type CommentInputPosition,
  type CommentSortOrder,
  type DiscussionMetadata,
} from '@slug/contract'
import styles from '../src/components/CommentEmbed.module.css'
import {useLanguage} from './Language'

interface EmbedProps {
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
}

export function CommentEmbed(props: EmbedProps) {
  const ui = useLanguage()
  const {owner, repo, article, origin, title, description} = props
  let frame!: HTMLIFrameElement
  const [height, setHeight] = createSignal(320)
  const [ready, setReady] = createSignal(false)
  const thread = new URL('/thread/', origin)
  thread.search = new URLSearchParams({owner, repo, article}).toString()
  if (props.category) thread.searchParams.set('category', props.category)
  if (props.inputPosition === 'top') thread.searchParams.set('inputPosition', 'top')
  if (props.defaultCommentOrder === 'newest') thread.searchParams.set('order', 'newest')
  // Only the fallback link localizes its URL. Reloading the frame loses drafts.
  const frameUrl = thread.href + '&embed=1'
  createEffect(
    () => ui.locale,
    language => {
      let synced = false
      const media = matchMedia('(prefers-color-scheme: dark)')
      function syncTheme() {
        const mode = document.documentElement.dataset.colorMode
        const theme = mode === 'dark' || (mode !== 'light' && media.matches) ? 'dark' : 'light'
        frame.contentWindow?.postMessage({v: 1, type: 'theme', theme}, origin)
      }
      function syncFrame() {
        synced = true
        const target = frame.contentWindow
        target?.postMessage({v: 1, type: 'language', language}, origin)
        target?.postMessage({v: 1, type: 'article', metadata: {title, description}}, origin)
        syncTheme()
      }
      function receive(event: MessageEvent) {
        if (event.source !== frame.contentWindow || event.origin !== origin) return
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
        if (message?.type === 'metadata') props.onMetadata?.(message.discussion)
        if (message?.type === 'error') props.onError?.(message.message)
      }
      const observer = new MutationObserver(syncTheme)
      observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-color-mode']})
      media.addEventListener('change', syncTheme)
      window.addEventListener('message', receive)
      // A fast cross-origin frame can announce readiness before hydration.
      if (frame.contentDocument?.URL !== 'about:blank') syncFrame()
      return () => {
        observer.disconnect()
        media.removeEventListener('change', syncTheme)
        window.removeEventListener('message', receive)
      }
    },
  )
  return (
    <section aria-label={ui.messages.controls.comments} class={styles.widget}>
      <iframe
        ref={element => (frame = element)}
        data-comment-embed="true"
        class={styles.frame}
        title={ui.messages.controls.comments}
        loading="lazy"
        allow="clipboard-write"
        src={frameUrl}
        style={{'--comment-frame-height': `${height()}px`}}
      />
      <a
        class={styles.fallbackLink}
        hidden={ready()}
        href={thread.href + (ui.locale === 'en' ? '' : '&lang=' + ui.locale)}
      >
        {ui.messages.controls.openDiscussion}
      </a>
    </section>
  )
}
