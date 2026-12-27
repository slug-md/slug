import type { Mermaid } from 'mermaid'

export interface RenderedMermaidPair {
  lightSvg: string
  darkSvg: string
}

/**
 * Strict SVG sanitizer for compiler-generated Mermaid output.
 * Strips scriptable tags, foreignObject, inline event handlers, dangerous URL schemes,
 * and any external http(s) references while preserving safe SVG geometry and styling.
 */
export function sanitizeMermaidSvg(svg: string): string {
  let clean = svg
  // Remove any script or foreignObject blocks
  clean = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  clean = clean.replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
  // Strip inline event handler attributes (on*)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  // Strip javascript:/vbscript:/data:text/html and external http(s) href/xlink:href values
  clean = clean.replace(
    /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|vbscript:|data:text\/html|https?:\/\/)[^"]*"|'\s*(?:javascript:|vbscript:|data:text\/html|https?:\/\/)[^']*')/gi,
    '',
  )
  return clean.trim()
}

/**
 * Lazily initialized build-time Mermaid v13 renderer.
 * Renders deterministically in Node without a browser DOM and never initializes unless
 * at least one admitted document contains a Mermaid block.
 */
export class LazyMermaidRenderer {
  private mermaid: Mermaid | null = null
  private diagramCounter = 0
  private _launchCount = 0
  private _renderCount = 0

  get launchCount(): number {
    return this._launchCount
  }

  get renderCount(): number {
    return this._renderCount
  }

  private async ensureEngine(): Promise<Mermaid> {
    if (this.mermaid) {
      return this.mermaid
    }

    const { createMermaid } = await import('mermaid')
    this.mermaid = createMermaid()
    this._launchCount += 1
    return this.mermaid
  }

  async renderLightDark(code: string): Promise<RenderedMermaidPair> {
    const mermaid = await this.ensureEngine()
    const index = ++this.diagramCounter
    this._renderCount += 1

    const renderWithTheme = async (theme: 'default' | 'dark', suffix: string) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme,
        sequence: { useMaxWidth: true },
        suppressErrorRendering: true,
      })
      await mermaid.parse(code)
      const { svg } = await mermaid.render(`mermaid-diagram-${index}-${suffix}`, code)
      // Mermaid 11 auto-runs on .mermaid, including v13's finished SVGs.
      // Mark them before first paint so injected renderers skip both themes.
      return sanitizeMermaidSvg(svg).replace(/^<svg\b/, '<svg data-processed="true"')
    }

    const lightSvg = await renderWithTheme('default', 'light')
    const darkSvg = await renderWithTheme('dark', 'dark')

    return { lightSvg, darkSvg }
  }

  async close(): Promise<void> {
    this.mermaid = null
  }
}
