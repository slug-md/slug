'use client'

import DOMPurify from 'dompurify'
import {useEffect, useMemo, useRef} from 'react'
import {hydrateCodeCopyButtons} from './copyCode'
import '../app/style.css'

const MATH_SELECTOR = 'math-renderer, pre[lang="math"], pre[data-type="math"], pre > code.language-math'
const MERMAID_SELECTOR =
  'section[data-type="mermaid"], .highlight-source-mermaid > pre, pre[lang="mermaid"], pre[data-type="mermaid"], pre > code.language-mermaid'

// Only preserve inline `style` on GitHub's native color chip <span> inside <code>.
const SAFE_COLOR_CHIP_STYLE_RE =
  /^background-color:\s*(?:#[\da-fA-F]{3,8}|rgba?\(\s*\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?){2,3}\s*\)|hsla?\(\s*\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?%){2}(?:\s*,\s*\d+(?:\.\d+)?)?\s*\))\s*;\s*height:\s*8px\s*;\s*width:\s*8px\s*;?$/i

let commentPurifier: ReturnType<typeof DOMPurify> | null = null

function getCommentPurifier() {
  if (commentPurifier) return commentPurifier
  const purifier = DOMPurify(window)
  // GitHub wraps viewscreen-enriched blocks (mermaid, geojson, etc.) with a client-side
  // loading spinner that only github.com's own scripts ever remove. Strip it upfront so
  // it never flashes or lingers below rendered diagrams or fallback code blocks.
  purifier.addHook('beforeSanitizeElements', node => {
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).classList.contains('js-render-enrichment-loader')) {
      ;(node as Element).remove()
    }
  })
  purifier.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName !== 'style') return
    const isGitHubColorChip =
      node.tagName === 'SPAN' &&
      node.parentElement?.tagName === 'CODE' &&
      SAFE_COLOR_CHIP_STYLE_RE.test(data.attrValue.trim())
    if (!isGitHubColorChip) {
      data.keepAttr = false
    }
  })
  purifier.addHook('afterSanitizeAttributes', node => {
    if (node.tagName === 'INPUT') {
      const inputType = node.getAttribute('type')?.toLowerCase()
      if (inputType !== 'checkbox') {
        ;(node as Element).remove()
        return
      }
      const isChecked = node.hasAttribute('checked')
      const isTaskCheckbox = node.classList.contains('task-list-item-checkbox')
      for (const attr of Array.from(node.attributes)) {
        node.removeAttribute(attr.name)
      }
      node.setAttribute('type', 'checkbox')
      node.setAttribute('disabled', '')
      if (isChecked) node.setAttribute('checked', '')
      if (isTaskCheckbox) node.setAttribute('class', 'task-list-item-checkbox')
      return
    }

    if (node.tagName === 'A') {
      const href = node.getAttribute('href')
      if (!href) {
        node.removeAttribute('target')
        node.removeAttribute('rel')
        return
      }
      if (node.closest?.('.email-hidden-toggle')) {
        node.setAttribute('href', '#')
        node.setAttribute('aria-expanded', 'false')
        node.setAttribute('aria-label', 'Toggle quoted email reply')
        node.removeAttribute('target')
        node.removeAttribute('rel')
        return
      }
      if (href.startsWith('#')) {
        node.removeAttribute('target')
        node.removeAttribute('rel')
        return
      }
      if (href.startsWith('/') && !href.startsWith('//')) {
        node.setAttribute('href', `https://github.com${href}`)
      }
      node.setAttribute('target', '_top')
      node.setAttribute('rel', 'noopener noreferrer nofollow')
    }
  })
  commentPurifier = purifier
  return purifier
}

export function sanitizeCommentHtml(html: string): string {
  return getCommentPurifier().sanitize(html, {
    USE_PROFILES: {html: true, svg: true},
    ADD_TAGS: ['math-renderer'],
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: /^math-renderer$/,
      attributeNameCheck: /^(?:class|display)$/,
      allowCustomizedBuiltInElements: false,
    },
    FORBID_TAGS: ['form', 'button', 'textarea', 'style', 'script', 'foreignObject'],
  })
}

function findHiddenEmailReply(toggle: Element): Element | null {
  let sibling = toggle.nextElementSibling
  while (sibling) {
    if (sibling.classList.contains('email-hidden-reply')) return sibling
    sibling = sibling.nextElementSibling
  }
  return toggle.parentElement?.querySelector('.email-hidden-reply') ?? null
}

function findHashTarget(container: HTMLElement, rawHash: string): Element | null {
  let id = rawHash.slice(1)
  try {
    id = decodeURIComponent(id)
  } catch {
    // Keep raw fragment when percent-decoding fails
  }
  if (!id) return null
  return (
    document.getElementById(id) ??
    document.getElementById(`user-content-${id}`) ??
    container.querySelector(`[name="${CSS.escape(id)}"]`)
  )
}

export function SafeHtml({html, className = 'markdown-body'}: {html: string; className?: string}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sanitized = useMemo(() => ({__html: sanitizeCommentHtml(html)}), [html])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    function handleClick(event: MouseEvent) {
      if (!container) return
      const anchor = (event.target as Element | null)?.closest?.('a')
      if (!anchor) return

      const toggle = anchor.closest('.email-hidden-toggle')
      if (toggle) {
        event.preventDefault()
        const replyBlock = findHiddenEmailReply(toggle)
        if (replyBlock) {
          const expanded = replyBlock.classList.toggle('expanded')
          anchor.setAttribute('aria-expanded', String(expanded))
        }
        return
      }

      const href = anchor.getAttribute('href') ?? ''
      if (href.startsWith('#') && href.length > 1 && window.parent !== window) {
        const target = findHashTarget(container, href)
        if (target) {
          event.preventDefault()
          target.scrollIntoView()
        }
      }
    }

    container.addEventListener('click', handleClick)
    hydrateCodeCopyButtons(container)

    const hasMath = Boolean(container.querySelector(MATH_SELECTOR))
    const hasMermaid = Boolean(container.querySelector(MERMAID_SELECTOR))
    if (!hasMath && !hasMermaid) {
      return () => {
        container.removeEventListener('click', handleClick)
      }
    }

    const controller = new AbortController()

    if (hasMath) {
      void import('./renderMath').then(({hydrateMathElements}) => {
        if (!controller.signal.aborted && container.isConnected) {
          hydrateMathElements(container)
        }
      })
    }

    if (hasMermaid) {
      void import('./renderMermaid').then(({hydrateMermaidElements}) => {
        if (!controller.signal.aborted && container.isConnected) {
          return hydrateMermaidElements(container, controller.signal).then(() => {
            if (!controller.signal.aborted && container.isConnected) {
              hydrateCodeCopyButtons(container)
            }
          })
        }
      })
    }

    return () => {
      controller.abort()
      container.removeEventListener('click', handleClick)
    }
  }, [sanitized])

  return <div ref={containerRef} className={'slug-comment-body ' + className} dangerouslySetInnerHTML={sanitized} />
}
