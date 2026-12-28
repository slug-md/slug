import {useEffect, useState} from 'react'
import {loginUrl} from './api'

// Keep DOMPurify, MathJax and Mermaid out of the SSR Worker. The server-rendered
// link remains usable if JavaScript is disabled or the comment bundle fails.
const loadThread = import.meta.env.SSR ? undefined : () => import('../../comments/src/Discussion')
type Thread = typeof import('../../comments/src/Discussion').InlineDiscussion

export function ArticleThread({threadUrl, returnPath}: {threadUrl: string; returnPath: string}) {
  const [Discussion, setDiscussion] = useState<Thread>()
  useEffect(() => {
    let active = true
    void loadThread?.()
      .then(({InlineDiscussion}) => {
        if (active) setDiscussion(() => InlineDiscussion)
      })
      .catch(() => {
        // The hosted thread is still reachable via the link below.
      })
    return () => {
      active = false
    }
  }, [])
  if (!Discussion) return <a href={threadUrl}>Open the comment thread</a>

  const source = new URL(threadUrl).searchParams
  const params = new URLSearchParams()
  for (const name of ['owner', 'repo', 'article', 'category']) {
    const value = source.get(name)
    if (value) params.set(name, value)
  }
  return <Discussion query={params.toString()} loginUrl={loginUrl(undefined, false, returnPath)} />
}
