'use client'

import {useEffect, useRef} from 'react'
import {attachMermaidPanZoom} from './mermaid-pan-zoom'

export function MermaidPanZoom() {
  const markerRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const parent = markerRef.current?.parentElement
    if (!parent) return

    const controller = new AbortController()
    for (const figure of parent.querySelectorAll<HTMLElement>('figure[data-mermaid-diagram="true"]')) {
      attachMermaidPanZoom(figure, controller.signal)
    }

    return () => {
      controller.abort()
    }
  }, [])

  return <span aria-hidden="true" hidden ref={markerRef} />
}
