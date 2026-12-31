import {createSignal, onSettled} from 'solid-js'
import {loginUrl} from './api'

// Keep the optional comment renderers out of the Worker and initial browser bundle.
const loadThread = import.meta.env.SSR ? undefined : () => import('comments/inline')

// Only mount a discussion for articles served by the bound Comments service.
// The original thread stays reachable without JS or if the module fails to load.
export function ArticleThread(props: {threadUrl: string; returnPath: string}) {
  let host!: HTMLDivElement
  const [mounted, setMounted] = createSignal(false)
  onSettled(() => {
    let active = true
    let dispose: (() => void) | undefined
    loadThread?.()
      .then(({mountDiscussion}) => {
        if (!active) return
        const source = new URL(props.threadUrl).searchParams
        const params = new URLSearchParams()
        for (const name of ['owner', 'repo', 'article', 'category']) {
          const value = source.get(name)
          if (value) params.set(name, value)
        }
        dispose = mountDiscussion(host, {
          query: params.toString(),
          loginUrl: loginUrl({reader: props.returnPath}),
          language: 'en',
        })
        setMounted(true)
      })
      .catch(() => {
        // The server-rendered link remains available.
      })
    return () => {
      active = false
      dispose?.()
    }
  })

  return (
    <>
      {!mounted() && (
        <a href={props.threadUrl} rel="ugc noreferrer">
          Open the comment thread
        </a>
      )}
      <div ref={el => (host = el)} />
    </>
  )
}
