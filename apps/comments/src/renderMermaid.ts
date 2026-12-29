import DOMPurify from 'dompurify'
import {createMermaid} from 'mermaid'
import {attachMermaidPanZoom} from './mermaidPanZoom'

const mermaid = createMermaid()
mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  sequence: {useMaxWidth: true},
  suppressErrorRendering: true,
})
let diagramCounter = 0

function sanitizeMermaidSvg(svg: string): string {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: {svg: true, svgFilters: true},
    ADD_ATTR: ['aria-roledescription', 'data-mermaid-version'],
    FORBID_TAGS: ['script', 'foreignObject', 'a', 'style'],
  })
}

// Mermaid 13's render validates the source. Per-render theme options let
// both SVGs share the engine without mutating its configuration mid-render.
async function renderMermaidLightDark(source: string) {
  const id = `comment-mermaid-${++diagramCounter}`
  const [light, dark] = await Promise.all([
    mermaid.render(id + '-light', source, {config: {theme: 'default'}}),
    mermaid.render(id + '-dark', source, {config: {theme: 'dark'}}),
  ])
  return {lightSvg: sanitizeMermaidSvg(light.svg), darkSvg: sanitizeMermaidSvg(dark.svg)}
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
