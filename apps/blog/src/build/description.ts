import { DESCRIPTION_AUTO_TRUNCATE_CODE_POINTS } from '@slug/contract'
import type { Content, Root } from 'mdast'

const BLOCK_NODE_TYPES = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'list',
  'listItem',
  'table',
  'tableRow',
  'tableCell',
  'footnoteDefinition',
])

const SKIP_NODE_TYPES = new Set([
  'yaml',
  'toml',
  'code',
  'html',
  'definition',
  'thematicBreak',
  'image',
  'imageReference',
])

export function truncateDescriptionAuto(rawText: string): string {
  const collapsed = rawText.replace(/\s+/g, ' ').trim()
  if (!collapsed) return ''
  const codePoints = Array.from(collapsed)
  if (codePoints.length <= DESCRIPTION_AUTO_TRUNCATE_CODE_POINTS) {
    return collapsed
  }
  return `${codePoints.slice(0, DESCRIPTION_AUTO_TRUNCATE_CODE_POINTS - 1).join('')}…`
}

function collectProseSegments(node: Root | Content, out: string[], skipH1: boolean): void {
  if (SKIP_NODE_TYPES.has(node.type)) {
    return
  }
  if (skipH1 && node.type === 'heading' && node.depth === 1) {
    return
  }

  if (node.type === 'text' || node.type === 'inlineCode') {
    if (node.value) {
      out.push(node.value)
    }
    return
  }

  if (node.type === 'break') {
    out.push(' ')
    return
  }

  if ('children' in node && Array.isArray(node.children)) {
    const isBlock = BLOCK_NODE_TYPES.has(node.type)
    if (isBlock && out.length > 0) {
      out.push(' ')
    }
    for (const child of node.children) {
      collectProseSegments(child as Content, out, skipH1)
    }
    if (isBlock && out.length > 0) {
      out.push(' ')
    }
  }
}

/**
 * Derive plain-text description from Markdown AST in document order:
 * - Skip front matter, markup, raw HTML, and fenced/indented code blocks.
 * - Collapse whitespace and truncate to 280 Unicode code points (279 + "…").
 * - Fall back to display title when the document has no prose.
 */
export function deriveProseDescription(tree: Root, displayTitle: string): string {
  const parts: string[] = []
  collectProseSegments(tree, parts, true)
  const prose = truncateDescriptionAuto(parts.join(''))
  if (prose.length > 0) {
    return prose
  }
  return truncateDescriptionAuto(displayTitle)
}
