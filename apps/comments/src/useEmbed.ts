import {createSignal, onCleanup} from 'solid-js'
import {
  isInterfaceLanguage,
  parseFrameParentMessage,
  type ArticleMetadata,
  type DiscussionMetadata,
  type FrameChildMessage,
  type InterfaceLanguage,
} from '@slug/contract'
import {embedOrigin} from './embedOrigin'

export function useEmbed(url: URL) {
  const initial = url.searchParams.get('lang')
  const [language, setLanguage] = createSignal<InterfaceLanguage>(isInterfaceLanguage(initial) ? initial : 'en')
  const [metadata, setMetadata] = createSignal<ArticleMetadata>()
  const embed = url.searchParams.get('embed') === '1' && window.parent !== window
  const parent = window.parent
  let origin: string | undefined

  function send(message: FrameChildMessage) {
    if (origin) parent.postMessage(message, origin)
  }

  function postHeight() {
    const height = document.body.getBoundingClientRect().height
    if (height > 0) send({v: 1, type: 'resize', height})
  }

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

  if (embed) {
    try {
      origin = embedOrigin(url, url.searchParams.get('article') ?? '', document.referrer)
    } catch {
      // The thread can show the API error without trusting an unknown parent.
    }
  }
  if (origin) {
    window.addEventListener('message', receive)
    send({v: 1, type: 'ready'})
    const resize = new ResizeObserver(postHeight)
    resize.observe(document.body)
    onCleanup(() => {
      origin = undefined
      resize.disconnect()
      window.removeEventListener('message', receive)
    })
  }

  function postMetadata(discussion: DiscussionMetadata) {
    send({v: 1, type: 'metadata', discussion})
  }

  function postError(message: string) {
    const trimmed = message.trim()
    if (trimmed) send({v: 1, type: 'error', message: trimmed.slice(0, 500)})
  }

  return {embed, language, metadata, postMetadata, postError}
}
