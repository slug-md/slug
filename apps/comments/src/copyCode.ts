let codeIdCounter = 0
let listenerInstalled = false
let lastAnnouncement = ''
const feedbackTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

const SVG_NS = 'http://www.w3.org/2000/svg'
const COPY_PATHS = [
  'M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z',
  'M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z',
]
const CHECK_PATH =
  'M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z'

function createIcon(className: string, paths: readonly string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('class', className)
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

function legacyCopy(text: string): boolean {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = Object.assign(document.createElement('textarea'), {value: text})
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0'
  document.body.append(field)
  field.select()
  try {
    return document.execCommand('copy')
  } finally {
    field.remove()
    previousFocus?.focus({preventScroll: true})
  }
}

function report(button: HTMLElement, ok: boolean) {
  const tip = button.nextElementSibling
  clearTimeout(feedbackTimers.get(button))
  button.removeAttribute('data-copied')
  button.removeAttribute('data-failed')
  let message = ok ? 'Copied' : 'Copy failed'
  if (message === lastAnnouncement) message += '\u00A0'
  lastAnnouncement = message
  if (tip) tip.textContent = ''
  void button.offsetWidth
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '')
  if (tip) {
    requestAnimationFrame(() => {
      tip.textContent = message
    })
  }
  feedbackTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied')
      button.removeAttribute('data-failed')
      if (tip) tip.textContent = ''
    }, 2000),
  )
}

function extractCodeText(target: HTMLElement): string {
  const snippetContent = target.closest('.code-block')?.getAttribute('data-snippet-clipboard-copy-content')
  if (snippetContent !== null && snippetContent !== undefined) return snippetContent
  const sourceEl = target.querySelector('code') ?? target
  return (sourceEl.textContent ?? '').replace(/\r?\n$/, '')
}

async function copyFromTarget(button: HTMLElement, target: HTMLElement) {
  const text = extractCodeText(target)
  if (!text) return
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error('Clipboard API unavailable')
    }
    await navigator.clipboard.writeText(text)
    report(button, true)
  } catch {
    report(button, legacyCopy(text))
  }
}

function installCopyListener() {
  if (listenerInstalled) return
  listenerInstalled = true
  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      event => {
        const cmdEvent = event as Event & {command?: string; source?: Element | null}
        if (cmdEvent.command !== '--copy') return
        if (cmdEvent.source instanceof HTMLElement && event.target instanceof HTMLElement) {
          void copyFromTarget(cmdEvent.source, event.target)
        }
      },
      true,
    )
  } else {
    document.addEventListener('click', event => {
      if (event.defaultPrevented) return
      const button = (event.target as Element | null)?.closest?.('button[command="--copy"]')
      if (!(button instanceof HTMLElement)) return
      const targetId = button.getAttribute('commandfor')
      const target = targetId ? document.getElementById(targetId) : null
      if (target) void copyFromTarget(button, target)
    })
  }
}

function detectLanguage(wrapper: HTMLElement, pre: HTMLElement): string | null {
  const highlightClass = Array.from(wrapper.classList).find(c => c.startsWith('highlight-source-'))
  if (highlightClass) return highlightClass.slice('highlight-source-'.length)
  const code = pre.querySelector('code')
  if (code) {
    const langClass = Array.from(code.classList).find(c => c.startsWith('language-'))
    if (langClass) return langClass.slice('language-'.length)
  }
  return pre.getAttribute('lang')
}

function shouldSkipPre(pre: HTMLElement): boolean {
  if (pre.closest('.blob-wrapper, .js-file-line-container, .mermaid-diagram')) return true
  if (pre.matches('pre[lang="math"], pre[data-type="math"]') || pre.closest('math-renderer')) return true
  if (pre.querySelector('code.language-math')) return true
  if (!pre.dataset.mermaidError) {
    if (
      pre.matches('pre[lang="mermaid"], pre[data-type="mermaid"]') ||
      pre.closest('section[data-type="mermaid"], .highlight-source-mermaid') ||
      pre.querySelector('code.language-mermaid')
    ) {
      return true
    }
  }
  return false
}

export function hydrateCodeCopyButtons(container: HTMLElement) {
  installCopyListener()
  const pres = Array.from(container.querySelectorAll<HTMLElement>('pre'))
  for (const pre of pres) {
    if (shouldSkipPre(pre)) continue
    let wrapper = pre.closest<HTMLElement>(
      '.snippet-clipboard-content, .highlight:not(.js-file-line-container), .code-block',
    )
    if (!wrapper) {
      wrapper = document.createElement('div')
      wrapper.className = 'code-block'
      pre.replaceWith(wrapper)
      wrapper.append(pre)
    } else {
      wrapper.classList.add('code-block')
    }
    if (wrapper.dataset.copyReady === 'true') continue
    wrapper.dataset.copyReady = 'true'

    if (!pre.id) {
      pre.id = `code-${++codeIdCounter}`
    }

    const lang = detectLanguage(wrapper, pre)
    const label = lang ? `Copy ${lang} code` : 'Copy code'

    const wrap = document.createElement('span')
    wrap.className = 'copy-wrap'

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'copy-btn'
    button.setAttribute('command', '--copy')
    button.setAttribute('commandfor', pre.id)
    button.setAttribute('aria-label', label)
    button.append(createIcon('copy-icon', COPY_PATHS), createIcon('copy-check', [CHECK_PATH]))

    const tip = document.createElement('span')
    tip.className = 'copy-tip'
    tip.setAttribute('role', 'status')

    wrap.append(button, tip)
    wrapper.append(wrap)
  }
}
