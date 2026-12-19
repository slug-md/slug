import DOMPurify from 'dompurify'
import {createMermaid, type Mermaid} from 'mermaid'
import {attachMermaidPanZoom} from './mermaidPanZoom'

let mermaidEngine: Mermaid | null = null
let diagramCounter = 0
let renderQueue: Promise<unknown> = Promise.resolve()

function getMermaidEngine(): Mermaid {
  if (!mermaidEngine) {
    mermaidEngine = createMermaid()
  }
  return mermaidEngine
}

function sanitizeMermaidSvg(svg: string): string {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: {svg: true, svgFilters: true},
    ADD_ATTR: ['aria-roledescription', 'data-mermaid-version'],
    FORBID_TAGS: ['script', 'foreignObject', 'a', 'style'],
  })
}

async function renderPairInternal(source: string): Promise<{lightSvg: string; darkSvg: string}> {
  const mermaid = getMermaidEngine()
  const idx = ++diagramCounter

  const renderTheme = async (theme: 'default' | 'dark', suffix: string) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      sequence: {useMaxWidth: true},
      suppressErrorRendering: true,
    })
    await mermaid.parse(source)
    const {svg} = await mermaid.render(`comment-mermaid-${idx}-${suffix}`, source)
    return sanitizeMermaidSvg(svg)
  }

  const lightSvg = await renderTheme('default', 'light')
  const darkSvg = await renderTheme('dark', 'dark')
  return {lightSvg, darkSvg}
}

/**
 * Render a Mermaid v13 diagram into sanitized light and dark SVGs, serialized through
 * a queue so concurrent comments never race shared theme initialization.
 */
export function renderMermaidLightDark(source: string): Promise<{lightSvg: string; darkSvg: string}> {
  const task = renderQueue.then(() => renderPairInternal(source))
  renderQueue = task.catch(() => {})
  return task
}

interface MermaidTarget {
  host: HTMLElement
  pre: HTMLElement | null
  source: string
}

function extractMermaidSource(host: HTMLElement, pre: HTMLElement | null): string {
  const fromPre = (pre?.querySelector('code')?.textContent ?? pre?.textContent ?? '').trim()
  if (fromPre) return fromPre

  const target = host.querySelector<HTMLElement>('.js-render-enrichment-target')
  const fromPlain = target?.getAttribute('data-plain')?.trim()
  if (fromPlain) return fromPlain

  const rawJson = target?.getAttribute('data-json')
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as {data?: unknown}
      if (typeof parsed.data === 'string' && parsed.data.trim()) {
        return parsed.data.trim()
      }
    } catch {
      // Ignore malformed enrichment JSON payloads
    }
  }

  return ''
}

function collectMermaidTargets(container: HTMLElement): MermaidTarget[] {
  const targets = new Map<HTMLElement, MermaidTarget>()

  const register = (host: HTMLElement, pre: HTMLElement | null) => {
    if (targets.has(host)) return
    targets.set(host, {
      host,
      pre,
      source: extractMermaidSource(host, pre),
    })
  }

  for (const section of container.querySelectorAll<HTMLElement>('section[data-type="mermaid"]')) {
    register(section, section.querySelector<HTMLElement>('pre'))
  }
  for (const pre of container.querySelectorAll<HTMLElement>('.highlight-source-mermaid > pre')) {
    const host = pre.closest<HTMLElement>('section[data-type="mermaid"], .highlight-source-mermaid') ?? pre
    register(host, pre)
  }
  for (const pre of container.querySelectorAll<HTMLElement>('pre[lang="mermaid"], pre[data-type="mermaid"]')) {
    const host = pre.closest<HTMLElement>('section[data-type="mermaid"], .highlight-source-mermaid') ?? pre
    register(host, pre)
  }
  for (const code of container.querySelectorAll<HTMLElement>('pre > code.language-mermaid')) {
    const pre = code.parentElement
    if (pre) {
      const host = pre.closest<HTMLElement>('section[data-type="mermaid"], .highlight-source-mermaid') ?? pre
      register(host, pre)
    }
  }

  return Array.from(targets.values())
}

export async function hydrateMermaidElements(container: HTMLElement, signal: AbortSignal): Promise<void> {
  const targets = collectMermaidTargets(container)

  for (const {host, pre, source} of targets) {
    if (signal.aborted || !host.isConnected) return
    for (const loader of host.querySelectorAll('.js-render-enrichment-loader')) {
      loader.remove()
    }
    if (!source) continue

    try {
      const {lightSvg, darkSvg} = await renderMermaidLightDark(source)
      if (signal.aborted || !host.isConnected) return

      const figure = document.createElement('figure')
      figure.className = 'mermaid-diagram'
      figure.setAttribute('data-mermaid-diagram', 'true')

      const lightDiv = document.createElement('div')
      lightDiv.className = 'mermaid-diagram-light'
      lightDiv.innerHTML = lightSvg

      const darkDiv = document.createElement('div')
      darkDiv.className = 'mermaid-diagram-dark'
      darkDiv.innerHTML = darkSvg

      figure.append(lightDiv, darkDiv)
      host.replaceWith(figure)
      attachMermaidPanZoom(figure, signal)
    } catch {
      // Preserve the original fenced Mermaid code block cleanly on syntax/render failure
      if (!signal.aborted && host.isConnected) {
        if (pre) {
          pre.dataset.mermaidError = 'true'
          if (host !== pre && host.matches('section[data-type="mermaid"]')) {
            host.replaceWith(pre)
          }
        } else {
          host.dataset.mermaidError = 'true'
        }
      }
    }
  }
}
