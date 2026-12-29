import DOMPurify from 'dompurify'
import {liteAdaptor} from 'mathjax-full/js/adaptors/liteAdaptor.js'
import {RegisterHTMLHandler} from 'mathjax-full/js/handlers/html.js'
import {TeX} from 'mathjax-full/js/input/tex.js'
import {AllPackages} from 'mathjax-full/js/input/tex/AllPackages.js'
import {mathjax} from 'mathjax-full/js/mathjax.js'
import {SVG} from 'mathjax-full/js/output/svg.js'
import fonts from 'virtual:slug-math-paths'
import {withGlyphs} from './mathGlyphs'

interface MathEngine {
  render: (tex: string, display: boolean, signal: AbortSignal) => Promise<string>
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
    async render(source, display, signal) {
      const {node, loading} = withGlyphs(fonts, () => doc.convert(source, {display}))
      if (!loading) return adaptor.outerHTML(node)

      // Save this equation before another conversion takes over the shared
      // renderer. Recompiling the TeX would register labels and macros twice.
      const equation = svg.math
      await loading
      if (signal.aborted) return ''
      return adaptor.outerHTML(doc.outputJax.typeset(equation, doc))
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

async function renderMathToSafeSvg(rawTex: string, display: boolean, signal: AbortSignal) {
  const tex = stripMathDelimiters(rawTex, display)
  if (!tex) return null

  const rawHtml = await getMathEngine().render(tex, display, signal)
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

export async function hydrateMathElements(container: HTMLElement, signal: AbortSignal): Promise<void> {
  // Preserve the compilation order for labels and macros shared by formulas.
  const targets = new Set(container.querySelectorAll<HTMLElement>('math-renderer'))
  for (const pre of container.querySelectorAll<HTMLElement>('pre[lang="math"], pre[data-type="math"]')) {
    targets.add(pre)
  }
  for (const code of container.querySelectorAll<HTMLElement>('pre > code.language-math')) {
    if (code.parentElement) targets.add(code.parentElement)
  }

  await Promise.all(
    Array.from(targets, async el => {
      if (signal.aborted || !el.isConnected) return
      const block = el.tagName === 'PRE'
      const rawText = (block ? el.querySelector('code') : null)?.textContent ?? el.textContent ?? ''
      const display =
        block ||
        el.classList.contains('js-display-math') ||
        el.getAttribute('display') === 'block' ||
        rawText.trim().startsWith('$$')
      try {
        const rendered = await renderMathToSafeSvg(rawText, display, signal)
        if (!rendered || signal.aborted || !el.isConnected) return
        const mjx = buildMathContainer(rendered.tex, rendered.svgHtml, display)
        if (mjx) el.replaceWith(mjx)
      } catch {
        // Leave the original formula or code block readable on failure.
      }
    }),
  )
}
