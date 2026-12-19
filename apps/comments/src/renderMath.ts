import DOMPurify from 'dompurify'
import {liteAdaptor} from 'mathjax-full/js/adaptors/liteAdaptor.js'
import {RegisterHTMLHandler} from 'mathjax-full/js/handlers/html.js'
import {TeX} from 'mathjax-full/js/input/tex.js'
import {AllPackages} from 'mathjax-full/js/input/tex/AllPackages.js'
import {mathjax} from 'mathjax-full/js/mathjax.js'
import {SVG} from 'mathjax-full/js/output/svg.js'

interface MathEngine {
  render: (tex: string, display: boolean) => string
}

let engine: MathEngine | null = null

function getMathEngine(): MathEngine {
  if (engine) return engine

  const adaptor = liteAdaptor()
  RegisterHTMLHandler(adaptor)
  const tex = new TeX({
    packages: AllPackages.filter(pkg => pkg !== 'html' && pkg !== 'action'),
  })
  const svg = new SVG({fontCache: 'none'})
  const doc = mathjax.document('', {InputJax: tex, OutputJax: svg})

  engine = {
    render(source: string, display: boolean): string {
      const node = doc.convert(source, {display})
      return adaptor.outerHTML(node)
    },
  }
  return engine
}

export function stripMathDelimiters(raw: string, display: boolean): string {
  const trimmed = raw.trim()
  if (display) {
    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length >= 4) {
      return trimmed.slice(2, -2).trim()
    }
    if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length >= 4) {
      return trimmed.slice(2, -2).trim()
    }
    if (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length >= 2) {
      return trimmed.slice(1, -1).trim()
    }
    return trimmed
  }
  if (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim()
  }
  if (trimmed.startsWith('\\(') && trimmed.endsWith('\\)') && trimmed.length >= 4) {
    return trimmed.slice(2, -2).trim()
  }
  return trimmed
}

export function renderMathToSafeSvg(rawTex: string, display: boolean): {tex: string; svgHtml: string} | null {
  const tex = stripMathDelimiters(rawTex, display)
  if (!tex) return null

  const rawHtml = getMathEngine().render(tex, display)
  const svgMatch = /<svg\b[\s\S]*<\/svg>/i.exec(rawHtml)
  if (!svgMatch) return null

  const svgHtml = DOMPurify.sanitize(svgMatch[0], {
    USE_PROFILES: {svg: true, svgFilters: true},
    ADD_ATTR: ['focusable', 'role', 'aria-hidden'],
    FORBID_TAGS: ['script', 'foreignObject', 'a', 'style'],
  })
  if (!svgHtml) return null
  return {tex, svgHtml}
}

function buildMathContainer(tex: string, svgHtml: string, display: boolean): HTMLElement | null {
  const container = document.createElement('mjx-container')
  container.className = 'MathJax'
  container.setAttribute('jax', 'SVG')
  if (display) {
    container.setAttribute('display', 'true')
  }
  container.setAttribute('data-math-rendered', 'true')
  container.innerHTML = svgHtml
  const svg = container.querySelector('svg')
  if (!svg) return null
  svg.setAttribute('aria-label', tex)
  return container
}

export function hydrateMathElements(container: HTMLElement): void {
  const mathRenderers = Array.from(container.querySelectorAll('math-renderer'))
  for (const el of mathRenderers) {
    const rawText = el.textContent ?? ''
    const display =
      el.classList.contains('js-display-math') ||
      el.getAttribute('display') === 'block' ||
      rawText.trim().startsWith('$$')
    try {
      const rendered = renderMathToSafeSvg(rawText, display)
      if (!rendered) continue
      const mjx = buildMathContainer(rendered.tex, rendered.svgHtml, display)
      if (!mjx) continue
      el.replaceWith(mjx)
    } catch {
      // Leave original formula source readable if rendering fails
    }
  }

  const mathBlocks = new Set<HTMLElement>()
  for (const pre of container.querySelectorAll<HTMLElement>('pre[lang="math"], pre[data-type="math"]')) {
    mathBlocks.add(pre)
  }
  for (const code of container.querySelectorAll<HTMLElement>('pre > code.language-math')) {
    if (code.parentElement) {
      mathBlocks.add(code.parentElement)
    }
  }

  for (const pre of mathBlocks) {
    const rawText = pre.querySelector('code')?.textContent ?? pre.textContent ?? ''
    try {
      const rendered = renderMathToSafeSvg(rawText, true)
      if (!rendered) continue
      const mjx = buildMathContainer(rendered.tex, rendered.svgHtml, true)
      if (!mjx) continue
      pre.replaceWith(mjx)
    } catch {
      // Leave original fenced math code block intact on error
    }
  }
}
