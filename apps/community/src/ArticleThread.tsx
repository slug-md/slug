import {useEffect, useRef, useState} from 'react'
import {loginUrl} from './api'

// Keep Solid and its optional renderers out of the server bundle.
const loadThread = import.meta.env.SSR ? undefined : () => import('comments/inline')

// Only hydrate the discussion for articles served by the bound Comments service.
// The original thread stays reachable without JS or if the module fails to load.
export function ArticleThread({threadUrl, returnPath}: {threadUrl: string; returnPath: string}) {
  const host = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState<string>()

  useEffect(() => {
    const element = host.current!
    let active = true
    let dispose: (() => void) | undefined
    loadThread?.()
      .then(({mountDiscussion}) => {
        if (!active) return
        const source = new URL(threadUrl).searchParams
        const params = new URLSearchParams()
        for (const name of ['owner', 'repo', 'article', 'category']) {
          const value = source.get(name)
          if (value) params.set(name, value)
        }
        dispose = mountDiscussion(element, {
          query: params.toString(),
          loginUrl: loginUrl({reader: returnPath}),
          language: 'en',
        })
        setMounted(threadUrl)
      })
      .catch(() => {
        // The server-rendered link remains available.
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [threadUrl, returnPath])

  return (
    <>
      {mounted !== threadUrl && (
        <a href={threadUrl} rel="ugc noreferrer">
          Open the comment thread
        </a>
      )}
      <div ref={host} />
    </>
  )
}
