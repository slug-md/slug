import { validateDecodedSegment, DESCRIPTION_MAX_CODE_POINTS } from '@slug/contract'
import type { Point, Position } from 'unist'
import type { VFile } from 'vfile'
import { matter } from 'vfile-matter'
import { resolveAliasTarget } from './aliases'
import { suggestClosestKey } from './sections'
import { validateLanguageTag } from './site-config'
import { recordVFileDiagnostic, type ParsedFrontMatter } from './vfile'

export type { ParsedFrontMatter } from './vfile'

const OPENING_FENCE_RE = /^---([ \t]*)$/
const CLOSING_FENCE_RE = /^---([ \t]*)$/

const KNOWN_FRONT_MATTER_KEYS = [
  'title',
  'slug',
  'description',
  'published',
  'date',
  'modified',
  'updated',
  'author',
  'tags',
  'draft',
  'comments',
  'toc',
  'lang',
  'translationKey',
  'aliases',
  'projects',
  'repo',
  'demo',
  'order',
] as const

const FRONT_MATTER_KEY_HINTS: Readonly<Record<string, string>> = {
  updatedAt: 'modified',
  updated_at: 'modified',
  lastmod: 'modified',
  lastModified: 'modified',
  last_modified: 'modified',
  edited: 'modified',
  created: 'published',
  createdAt: 'published',
  created_at: 'published',
  pubDate: 'published',
  pubdate: 'published',
  publishedAt: 'published',
  published_at: 'published',
  tag: 'tags',
  category: 'tags',
  categories: 'tags',
  keywords: 'tags',
  alias: 'aliases',
  redirect: 'aliases',
  redirects: 'aliases',
  redirectFrom: 'aliases',
  redirect_from: 'aliases',
  permalink: 'slug',
  path: 'slug',
  summary: 'description',
  excerpt: 'description',
  subtitle: 'description',
  tableOfContents: 'toc',
  table_of_contents: 'toc',
  language: 'lang',
  locale: 'lang',
  unpublished: 'draft',
  wip: 'draft',
  repository: 'repo',
  github: 'repo',
  preview: 'demo',
  live: 'demo',
  weight: 'order',
  position: 'order',
  sort: 'order',
}

interface DelimiterWarning {
  message: string
  place: Point
}

type DelimiterCheckResult =
  | { kind: 'none' }
  | {
      kind: 'valid'
      yamlLines: string[]
      normalizedSource?: string
      warnings: DelimiterWarning[]
    }
  | { kind: 'invalid'; message: string; place: Point }

/**
 * Inspect leading frontmatter delimiters without invoking a Markdown parser.
 * Trims trailing horizontal whitespace on opening/closing `---` fences with a non-fatal
 * warning so `vfile-matter` and `remark-frontmatter` stay strictly aligned without
 * failing builds on invisible trailing spaces, while still rejecting unterminated blocks.
 */
function inspectFrontMatterDelimiters(source: string): DelimiterCheckResult {
  const tokens = source.split(/(\r\n|\r|\n)/)
  const lines: string[] = []
  const eols: string[] = []
  for (let idx = 0; idx < tokens.length; idx += 2) {
    lines.push(tokens[idx] ?? '')
    eols.push(tokens[idx + 1] ?? '')
  }

  const firstLine = lines[0] ?? ''
  const openMatch = OPENING_FENCE_RE.exec(firstLine)
  if (!openMatch) {
    return { kind: 'none' }
  }

  for (let i = 1; i < lines.length; i++) {
    const closeMatch = CLOSING_FENCE_RE.exec(lines[i]!)
    if (!closeMatch) continue

    const warnings: DelimiterWarning[] = []
    let needsNormalize = false

    if (openMatch[1]!.length > 0) {
      warnings.push({
        message: "Trailing whitespace after opening '---' front matter delimiter was trimmed",
        place: { line: 1, column: 4 },
      })
      lines[0] = '---'
      needsNormalize = true
    }

    if (closeMatch[1]!.length > 0) {
      warnings.push({
        message: "Trailing whitespace after closing '---' front matter delimiter was trimmed",
        place: { line: i + 1, column: 4 },
      })
      lines[i] = '---'
      needsNormalize = true
    }

    let normalizedSource: string | undefined
    if (needsNormalize) {
      const rebuilt: string[] = []
      for (let k = 0; k < lines.length; k++) {
        rebuilt.push(lines[k]!, eols[k]!)
      }
      normalizedSource = rebuilt.join('')
    }

    return {
      kind: 'valid',
      yamlLines: lines.slice(1, i),
      normalizedSource,
      warnings,
    }
  }

  return {
    kind: 'invalid',
    message: "Unterminated YAML front matter: missing closing '---' delimiter",
    place: { line: 1, column: 1 },
  }
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function findYamlFieldPlace(yamlLines: readonly string[], fieldName: string): Point | undefined {
  const parts = fieldName
    .split('.')
    .map(p => p.replace(/\[\d+\]$/, ''))
    .filter(Boolean)
  const target = parts[parts.length - 1] ?? fieldName
  const keyRe = new RegExp(`^([ \\t]*)["']?${escapeRegExp(target)}["']?[ \\t]*:`)
  const inlineRe = new RegExp(`(?:^|[{,\\s])(["']?${escapeRegExp(target)}["']?)[ \\t]*:`)
  for (let i = 0; i < yamlLines.length; i++) {
    const line = yamlLines[i]!
    const m = keyRe.exec(line)
    if (m) {
      const col = line.indexOf(target, m[1]!.length) + 1
      // Line 1 is the opening `---` fence, so YAML line index `i` is file line `i + 2`.
      return { line: i + 2, column: col > 0 ? col : 1 }
    }
    const inlineMatch = inlineRe.exec(line)
    if (inlineMatch) {
      const col = line.indexOf(target, inlineMatch.index) + 1
      return { line: i + 2, column: col > 0 ? col : 1 }
    }
  }
  return undefined
}

function extractYamlErrorPlace(err: unknown): Position | Point {
  if (err && typeof err === 'object' && 'linePos' in err && Array.isArray(err.linePos) && err.linePos.length > 0) {
    const startRaw = err.linePos[0] as { line?: number; col?: number } | undefined
    const endRaw = err.linePos[1] as { line?: number; col?: number } | undefined
    if (typeof startRaw?.line === 'number' && typeof startRaw?.col === 'number') {
      const start: Point = { line: startRaw.line + 1, column: startRaw.col }
      if (typeof endRaw?.line === 'number' && typeof endRaw?.col === 'number') {
        return {
          start,
          end: { line: endRaw.line + 1, column: endRaw.col },
        }
      }
      return start
    }
  }
  return { line: 2, column: 1 }
}

function formatBooleanTypeHint(fieldName: string, raw: unknown): string {
  if (typeof raw === 'string' && /^(?:yes|no|on|off|true|false)$/i.test(raw.trim())) {
    return `${fieldName} must be a boolean (use unquoted true or false instead of "${raw.trim()}")`
  }
  return `${fieldName} must be a boolean`
}

function formatStringQuoteHint(baseMessage: string, raw: unknown): string {
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return `${baseMessage} (wrap numbers or booleans in quotes, e.g. "${String(raw)}")`
  }
  return baseMessage
}

function emptyFrontMatter(): ParsedFrontMatter {
  return { tags: [], draft: false }
}

/**
 * Extract YAML frontmatter from a `VFile` via `vfile-matter` (without stripping the
 * original source or invoking a Markdown parser) and validate all fields, attaching
 * diagnostics with accurate source positions directly to the `VFile`.
 */
export function extractAndValidateFrontMatter(
  file: VFile,
  options?: { sectionNames?: ReadonlySet<string> },
): ParsedFrontMatter {
  const source = file.data.originalSource ?? String(file)
  const delimiterCheck = inspectFrontMatterDelimiters(source)

  if (delimiterCheck.kind === 'invalid') {
    recordVFileDiagnostic(file, {
      code: 'INVALID_FRONT_MATTER',
      field: 'front-matter',
      message: delimiterCheck.message,
      place: delimiterCheck.place,
    })
    const empty = emptyFrontMatter()
    file.data.frontMatter = empty
    return empty
  }

  if (delimiterCheck.kind === 'valid') {
    for (const warning of delimiterCheck.warnings) {
      recordVFileDiagnostic(file, {
        code: 'FRONT_MATTER_DELIMITER_WHITESPACE',
        field: 'front-matter',
        message: warning.message,
        place: warning.place,
        severity: 'warning',
      })
    }
    if (delimiterCheck.normalizedSource !== undefined) {
      file.value = delimiterCheck.normalizedSource
    }
  }

  try {
    // YAML 1.2 `core` schema keeps unquoted ISO date/timestamp scalars (e.g. `2024-05-04`)
    // as raw strings without host-timezone coercion, while preserving `file.value` intact.
    matter(file, { strip: false, yaml: { schema: 'core' } })
  } catch (err) {
    recordVFileDiagnostic(file, {
      code: 'INVALID_FRONT_MATTER',
      field: 'front-matter',
      message: err instanceof Error ? err.message : String(err),
      place: extractYamlErrorPlace(err),
    })
    const empty = emptyFrontMatter()
    file.data.frontMatter = empty
    return empty
  }

  file.data.hasBody =
    delimiterCheck.kind === 'valid'
      ? source
          .split(/\r\n|\r|\n/)
          .slice(delimiterCheck.yamlLines.length + 2)
          .some(line => line.trim().length > 0)
      : !!source.trim()
  const rawMatter = file.data.matter
  if (rawMatter !== undefined && rawMatter !== null && (typeof rawMatter !== 'object' || Array.isArray(rawMatter))) {
    recordVFileDiagnostic(file, {
      code: 'INVALID_FRONT_MATTER',
      field: 'front-matter',
      message: 'Front matter must be a YAML mapping/object',
      place: { line: 2, column: 1 },
    })
    const empty = emptyFrontMatter()
    file.data.frontMatter = empty
    return empty
  }

  const data = (rawMatter ?? {}) as Record<string, unknown>
  const yamlLines = delimiterCheck.kind === 'valid' ? delimiterCheck.yamlLines : []
  const knownSet = new Set<string>(KNOWN_FRONT_MATTER_KEYS)

  for (const key of Object.keys(data)) {
    if (!knownSet.has(key)) {
      const suggestion = suggestClosestKey(key, KNOWN_FRONT_MATTER_KEYS, FRONT_MATTER_KEY_HINTS)
      const hint = suggestion ? `. Did you mean "${suggestion}"?` : ''
      recordVFileDiagnostic(file, {
        code: 'UNKNOWN_FRONT_MATTER_KEY',
        field: key,
        message: `Unknown front matter key "${key}"${hint}`,
        place: findYamlFieldPlace(yamlLines, key),
        severity: /^drafts?$/i.test(key) ? 'error' : 'warning',
      })
    }
  }

  if (data.comments !== undefined && data.comments !== null && typeof data.comments !== 'boolean') {
    recordVFileDiagnostic(file, {
      code: 'INVALID_FRONT_MATTER',
      field: 'comments',
      message: formatBooleanTypeHint('comments', data.comments),
      place: findYamlFieldPlace(yamlLines, 'comments'),
    })
  }

  let toc: boolean | undefined
  if (data.toc !== undefined && data.toc !== null) {
    if (typeof data.toc !== 'boolean') {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'toc',
        message: formatBooleanTypeHint('toc', data.toc),
        place: findYamlFieldPlace(yamlLines, 'toc'),
      })
    } else {
      toc = data.toc
    }
  }

  let lang: string | undefined
  if (data.lang !== undefined && data.lang !== null) {
    if (typeof data.lang !== 'string') {
      recordVFileDiagnostic(file, {
        code: 'INVALID_LANG',
        field: 'lang',
        message: 'lang must be a BCP 47 language tag string (e.g. "en", "zh-CN", or "ja")',
        place: findYamlFieldPlace(yamlLines, 'lang'),
      })
    } else if (data.lang.trim().length > 0) {
      const langCheck = validateLanguageTag(data.lang, file.path, 'lang')
      if (!langCheck.ok) {
        recordVFileDiagnostic(file, {
          code: langCheck.error.code,
          field: 'lang',
          message: langCheck.error.message,
          place: findYamlFieldPlace(yamlLines, 'lang'),
        })
      } else {
        lang = langCheck.lang
      }
    }
  }

  let translationKey: string | undefined
  if (data.translationKey !== undefined) {
    if (typeof data.translationKey !== 'string' || !data.translationKey.trim()) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'translationKey',
        message: 'translationKey must be a non-empty string shared by the translations of one article',
        place: findYamlFieldPlace(yamlLines, 'translationKey'),
      })
    } else {
      translationKey = data.translationKey.trim().normalize('NFC')
    }
  }

  let aliases: string[] | undefined
  if (data.aliases !== undefined && data.aliases !== null) {
    const rawAliases = typeof data.aliases === 'string' ? [data.aliases] : data.aliases
    if (!Array.isArray(rawAliases)) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_ALIAS',
        field: 'aliases',
        message: 'aliases must be a site-relative path string or array of paths starting with "/"',
        place: findYamlFieldPlace(yamlLines, 'aliases'),
      })
    } else {
      const normalizedAliases: string[] = []
      const seenAliasOutputs = new Set<string>()
      for (const item of rawAliases) {
        if (typeof item !== 'string' || item.trim().length === 0) {
          recordVFileDiagnostic(file, {
            code: 'INVALID_ALIAS',
            field: 'aliases',
            message: 'Every alias must be a non-empty string starting with "/"',
            place: findYamlFieldPlace(yamlLines, 'aliases'),
          })
          continue
        }
        const resolved = resolveAliasTarget(item, options?.sectionNames)
        if (!resolved.ok) {
          recordVFileDiagnostic(file, {
            code: 'INVALID_ALIAS',
            field: 'aliases',
            message: resolved.message,
            place: findYamlFieldPlace(yamlLines, 'aliases'),
          })
          continue
        }
        const lowerOut = resolved.value.outputRelPath.toLowerCase()
        if (!seenAliasOutputs.has(lowerOut)) {
          seenAliasOutputs.add(lowerOut)
          normalizedAliases.push(resolved.value.decodedAliasPath)
        }
      }
      if (normalizedAliases.length > 0) {
        aliases = normalizedAliases
      }
    }
  }

  let draft = false
  if (data.draft !== undefined) {
    if (typeof data.draft !== 'boolean') {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'draft',
        message: formatBooleanTypeHint('draft', data.draft),
        place: findYamlFieldPlace(yamlLines, 'draft'),
      })
    } else {
      draft = data.draft
    }
  }

  let slug: string | undefined
  if (data.slug !== undefined) {
    const value = data.slug
    const result =
      typeof value === 'string' && value === value.trim() ? validateDecodedSegment(value, 'stem') : undefined
    if (result?.ok) {
      slug = result.value
    } else {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'slug',
        message: result
          ? result.error.message
          : formatStringQuoteHint('slug must be a string without surrounding whitespace', value),
        place: findYamlFieldPlace(yamlLines, 'slug'),
      })
    }
  }

  let title: string | undefined
  if (data.title !== undefined && data.title !== null) {
    if (typeof data.title !== 'string') {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'title',
        message: formatStringQuoteHint('title must be a string', data.title),
        place: findYamlFieldPlace(yamlLines, 'title'),
      })
    } else {
      const trimmed = data.title.trim()
      if (trimmed.length > 0) {
        title = trimmed
      }
    }
  }

  let description: string | undefined
  if (data.description !== undefined && data.description !== null) {
    if (typeof data.description !== 'string') {
      recordVFileDiagnostic(file, {
        code: 'INVALID_DESCRIPTION',
        field: 'description',
        message: formatStringQuoteHint('description must be a string or null', data.description),
        place: findYamlFieldPlace(yamlLines, 'description'),
      })
    } else {
      const trimmed = data.description.trim()
      if (trimmed.length > 0) {
        const cpCount = Array.from(trimmed).length
        if (cpCount > DESCRIPTION_MAX_CODE_POINTS) {
          recordVFileDiagnostic(file, {
            code: 'DESCRIPTION_TOO_LONG',
            field: 'description',
            message: `description has ${cpCount} Unicode code points, exceeding the maximum of ${DESCRIPTION_MAX_CODE_POINTS}`,
            place: findYamlFieldPlace(yamlLines, 'description'),
          })
        } else {
          description = trimmed
        }
      }
    }
  }

  const formatDateTypeMessage = (fieldName: string, raw: unknown) =>
    typeof raw === 'number'
      ? `${fieldName} must be an ISO date or timestamp string (use YYYY-MM-DD format, e.g. 2024-05-04)`
      : `${fieldName} must be a non-empty ISO date or timestamp string`

  let publishedRaw: string | undefined
  let publishedField: 'published' | 'date' | undefined
  if (data.published !== undefined && data.published !== null) {
    if (typeof data.published !== 'string' || data.published.trim().length === 0) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_DATE',
        field: 'published',
        message: formatDateTypeMessage('published', data.published),
        place: findYamlFieldPlace(yamlLines, 'published'),
      })
    } else {
      publishedRaw = data.published.trim()
      publishedField = 'published'
    }
  } else if (data.date !== undefined && data.date !== null) {
    if (typeof data.date !== 'string' || data.date.trim().length === 0) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_DATE',
        field: 'date',
        message: formatDateTypeMessage('date', data.date),
        place: findYamlFieldPlace(yamlLines, 'date'),
      })
    } else {
      publishedRaw = data.date.trim()
      publishedField = 'date'
    }
  }

  let modifiedRaw: string | undefined
  let modifiedField: 'modified' | 'updated' | undefined
  if (data.modified !== undefined && data.modified !== null) {
    if (typeof data.modified !== 'string' || data.modified.trim().length === 0) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_DATE',
        field: 'modified',
        message: formatDateTypeMessage('modified', data.modified),
        place: findYamlFieldPlace(yamlLines, 'modified'),
      })
    } else {
      modifiedRaw = data.modified.trim()
      modifiedField = 'modified'
    }
  } else if (data.updated !== undefined && data.updated !== null) {
    if (typeof data.updated !== 'string' || data.updated.trim().length === 0) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_DATE',
        field: 'updated',
        message: formatDateTypeMessage('updated', data.updated),
        place: findYamlFieldPlace(yamlLines, 'updated'),
      })
    } else {
      modifiedRaw = data.updated.trim()
      modifiedField = 'updated'
    }
  }

  let author: string | undefined
  if (data.author !== undefined && data.author !== null) {
    if (typeof data.author !== 'string') {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'author',
        message: formatStringQuoteHint('author must be a string', data.author),
        place: findYamlFieldPlace(yamlLines, 'author'),
      })
    } else {
      const trimmed = data.author.trim()
      if (trimmed.length > 0) {
        author = trimmed
      }
    }
  }

  const tags: string[] = []
  if (data.tags !== undefined && data.tags !== null) {
    const rawTags = typeof data.tags === 'string' ? [data.tags] : data.tags
    if (!Array.isArray(rawTags)) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_FRONT_MATTER',
        field: 'tags',
        message: 'tags must be a string or an array of strings',
        place: findYamlFieldPlace(yamlLines, 'tags'),
      })
    } else {
      const seen = new Set<string>()
      for (const item of rawTags) {
        if (typeof item !== 'string') {
          recordVFileDiagnostic(file, {
            code: 'INVALID_FRONT_MATTER',
            field: 'tags',
            message: formatStringQuoteHint('Every tag must be a string', item),
            place: findYamlFieldPlace(yamlLines, 'tags'),
          })
          continue
        }
        const trimmed = item.trim()
        if (trimmed.length > 0 && !seen.has(trimmed)) {
          seen.add(trimmed)
          tags.push(trimmed)
        }
      }
    }
  }

  const normalized: ParsedFrontMatter = {
    title,
    slug,
    description,
    publishedRaw,
    publishedField,
    modifiedRaw,
    modifiedField,
    author,
    tags,
    ...(typeof data.comments === 'boolean' ? { comments: data.comments } : {}),
    ...(toc !== undefined ? { toc } : {}),
    ...(lang !== undefined ? { lang } : {}),
    ...(translationKey !== undefined ? { translationKey } : {}),
    ...(aliases !== undefined ? { aliases } : {}),
    draft,
  }
  file.data.frontMatter = normalized
  return normalized
}
