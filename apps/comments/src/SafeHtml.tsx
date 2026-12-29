import clsx from 'clsx'
import DOMPurify from 'dompurify'
import {createEffect, createMemo, onSettled} from 'solid-js'
import {hydrateCodeCopyButtons} from './copyCode'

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

// Leave the sanitized source in place until its renderer is ready.
function renderRichContent(container: HTMLElement, preview: boolean) {
  const math = container.querySelector(MATH_SELECTOR)
  const mermaid = container.querySelector(MERMAID_SELECTOR)
  if (!math && !mermaid) return

  const controller = new AbortController()
  const {signal} = controller
  let observer: IntersectionObserver | undefined
  const current = () => !signal.aborted && container.isConnected

  // A stale tab can lose access to a chunk after deployment. Keep the
  // sanitized source readable and let the other renderer load independently.
  async function renderMath() {
    const renderer = await import('./renderMath').catch(() => null)
    if (renderer && current()) await renderer.hydrateMathElements(container, signal)
  }

  async function renderMermaid() {
    const renderer = await import('./renderMermaid').catch(() => null)
    if (!renderer || !current()) return
    await renderer.hydrateMermaidElements(container, signal)
    if (current()) hydrateCodeCopyButtons(container)
  }

  function start() {
    observer?.disconnect()
    if (!current()) return
    if (math) void renderMath()
    if (mermaid) void renderMermaid()
  }

  if (preview || !window.IntersectionObserver) {
    start()
  } else {
    observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) start()
      },
      {rootMargin: '600px 0px'},
    )
    // In a short cross-origin frame only the comment header might be visible.
    observer.observe(container.parentElement ?? container)
  }

  return () => {
    observer?.disconnect()
    controller.abort()
  }
}

export function SafeHtml(props: {html: string; class?: string; preview?: boolean}) {
  let container!: HTMLDivElement

  function handleClick(event: MouseEvent) {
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

  onSettled(() => {
    container.addEventListener('click', handleClick)
    return () => container.removeEventListener('click', handleClick)
  })

  // Keep live diagrams and copy controls intact when an unrelated part of the comment changes.
  const body = createMemo(() => props.html)
  createEffect(body, html => {
    container.innerHTML = sanitizeCommentHtml(html)
    hydrateCodeCopyButtons(container)

    return renderRichContent(container, Boolean(props.preview))
  })

  return <div ref={element => (container = element)} class={clsx('markdown-body', 'slug-comment-body', props.class)} />
}
