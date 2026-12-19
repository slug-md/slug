'use client'

import {useRouter} from 'next/navigation'
import {useEffect} from 'react'

// Markdown is rendered once at build time. Enhance only known publication
// links and leave assets, modified clicks and fragment navigation native.
export function MarkdownNavigation({basePath}: {basePath: string}) {
  const router = useRouter()
  useEffect(() => {
    function navigate(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>('.markdown-body a[data-slug-page]')
          : null
      if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return
      const url = new URL(link.href)
      if (url.origin !== location.origin || !url.pathname.startsWith(basePath + '/')) return
      if (url.pathname === location.pathname && url.search === location.search) return
      const path = url.pathname.slice(basePath.length)
      if (path.startsWith('//')) return
      event.preventDefault()
      router.push(path + url.search + url.hash)
    }
    document.addEventListener('click', navigate)
    return () => document.removeEventListener('click', navigate)
  }, [basePath, router])
  return null
}
