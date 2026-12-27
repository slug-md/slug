import type { Node, Point, Position } from 'unist'
import { VFile } from 'vfile'
import type { BuildDiagnostic, TocEntry } from './types'

export type VFileMessage = VFile['messages'][number]

export interface ParsedFrontMatter {
  title?: string
  slug?: string
  description?: string
  publishedRaw?: string
  publishedField?: 'published' | 'date'
  modifiedRaw?: string
  modifiedField?: 'modified' | 'updated'
  author?: string
  tags: string[]
  draft: boolean
  comments?: boolean
  toc?: boolean
  lang?: string
  translationKey?: string
  aliases?: string[]
}

export interface MermaidBlockRef {
  index: number
  value: string
  position?: Position
}

declare module 'vfile' {
  interface DataMap {
    /** Raw frontmatter object populated by `vfile-matter`. */
    matter?: unknown
    /** Validated and normalized frontmatter metadata. */
    frontMatter?: ParsedFrontMatter
    /** Original Markdown source preserved even after unified `process()` serializes `file.value`. */
    originalSource?: string
    /** Document filename stem (without extension), used as display title fallback. */
    stem?: string
    /** Explicit non-humanized fallback title (e.g. configured section title). */
    fallbackTitle?: string
    hasBody?: boolean
    headingOnly?: boolean
    hasAuthoredTitle?: boolean
    /** Resolved display title. */
    title?: string
    /** Resolved plain-text description / excerpt. */
    description?: string
    /** Estimated reading time in minutes, localized at render time. */
    readingTime?: number
    /** Content-root-relative POSIX asset paths referenced by this document. */
    assets?: string[]
    /** Relative Markdown links that did not resolve to any published document. */
    unresolvedMarkdownLinks?: string[]
    /** Extracted Mermaid diagram blocks awaiting build-time rendering. */
    mermaidBlocks?: MermaidBlockRef[]
    /** Extracted section headings (h2-h4) for table of contents rendering. */
    toc?: TocEntry[]
  }
}

const diagnosticFieldByMessage = new WeakMap<VFileMessage, string>()

/**
 * Create a per-document `VFile` from raw Markdown source, normalizing away a leading
 * UTF-8 BOM so `vfile-matter` and `remark-frontmatter` observe identical line/column offsets.
 */
export function createMarkdownVFile(sourcePath: string, rawContent: string): VFile {
  const normalized = rawContent.startsWith('\uFEFF') ? rawContent.slice(1) : rawContent
  const file = new VFile({ path: sourcePath, value: normalized })
  file.data.originalSource = normalized
  file.data.assets = []
  return file
}

export interface RecordVFileDiagnosticOptions {
  code: string
  message: string
  field?: string
  place?: Node | Position | Point
  severity?: 'error' | 'warning'
}

export function recordVFileDiagnostic(file: VFile, options: RecordVFileDiagnosticOptions): VFileMessage {
  const place: Point | Position | undefined =
    options.place && 'type' in options.place ? options.place.position : options.place
  const msg = file.message(options.message, {
    place,
    source: 'slug',
    ruleId: options.code,
  })
  msg.fatal = options.severity !== 'warning'
  if (options.field) {
    diagnosticFieldByMessage.set(msg, options.field)
  }
  return msg
}

export function vfileMessagesToBuildDiagnostics(file: VFile, fromIndex = 0): BuildDiagnostic[] {
  const result: BuildDiagnostic[] = []
  for (const msg of file.messages.slice(fromIndex)) {
    const place = msg.place
    let endLine: number | undefined
    let endColumn: number | undefined
    if (place && 'end' in place && place.end) {
      endLine = place.end.line ?? undefined
      endColumn = place.end.column ?? undefined
    }

    const diag: BuildDiagnostic = {
      file: msg.file || file.path || undefined,
      field: diagnosticFieldByMessage.get(msg),
      code: msg.ruleId ?? 'VFILE_DIAGNOSTIC',
      message: msg.reason,
      severity: msg.fatal === false ? 'warning' : 'error',
    }
    if (msg.line != null) diag.line = msg.line
    if (msg.column != null) diag.column = msg.column
    if (endLine !== undefined) diag.endLine = endLine
    if (endColumn !== undefined) diag.endColumn = endColumn

    result.push(diag)
  }
  return result
}
