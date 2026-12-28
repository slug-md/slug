import {ARTICLE_ROUTE_SEGMENT, encodePathSegment, validateDecodedSegment} from '@slug/contract'
import {isNavigationIcon, renderNavigationIcon} from './navigation-icons'
import {countPosts} from './article-groups'
import {getMessages, type SiteMessages} from '../lib/i18n'
import type {BuildDiagnostic, PublicationModel} from './types'

export interface Section {
  kind: 'posts' | 'projects' | 'tree'
  name: string
  title: string
  feed: boolean
  explicitTitle?: boolean
  titleKey?: keyof SiteMessages['nav']
}
export interface NavigationItem {
  path: string
  label: string
  labelKey?: keyof SiteMessages['nav']
  iconSvg?: string
  count?: number
}
export type NavigationConfig = 'auto' | {path: string; label?: string; icon?: string}[]

export interface ContentSettings {
  sections?: Section[]
  pages?: string[]
  nav?: NavigationConfig
}

export interface FieldLocation {
  line?: number
  column?: number
}

export type FieldLocator = (field: string) => FieldLocation

export interface NavigationDiagnosticHints {
  locate?: FieldLocator
  file?: string
  draftPaths?: ReadonlySet<string>
  unlistedRootPages?: ReadonlyMap<string, string>
  navOrder?: ReadonlyMap<string, number>
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const prev = Array.from({length: b.length + 1}, (_, j) => j)
  const curr = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost)
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j]!
  }
  return prev[b.length]!
}

export function suggestClosestKey(
  input: string,
  allowed: readonly string[],
  explicitHints?: Readonly<Record<string, string>>,
): string | undefined {
  const lower = input.toLowerCase()
  const collapsed = lower.replace(/[-_]/g, '')
  if (explicitHints) {
    const direct = explicitHints[input] ?? explicitHints[lower] ?? explicitHints[collapsed]
    if (direct) return direct
  }
  for (const candidate of allowed) {
    if (candidate.toLowerCase().replace(/[-_]/g, '') === collapsed) {
      return candidate
    }
  }
  let best: string | undefined
  let bestDist = Infinity
  for (const candidate of allowed) {
    const dist = levenshtein(lower, candidate.toLowerCase())
    const threshold = Math.min(2, Math.floor(Math.max(lower.length, candidate.length) / 2))
    if (dist > 0 && dist <= threshold && dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  return best
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function createTextFieldLocator(rawText: string): FieldLocator {
  const withoutBom = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText
  const lines = withoutBom.split(/\r\n|\r|\n/)

  return (field: string): FieldLocation => {
    const parts = field
      .split('.')
      .map(part => part.replace(/\[\d+\]$/, ''))
      .filter(Boolean)
    if (parts.length === 0) return {}

    let startLineIdx = 0
    let minIndent = -1
    let foundLine: number | undefined
    let foundCol: number | undefined

    for (const seg of parts) {
      const escaped = escapeRegExp(seg)
      const blockRe = new RegExp(`^([ \\t]*)["']?${escaped}["']?[ \\t]*:`)
      const inlineRe = new RegExp(`(?:^|[{,\\s])(["']?${escaped}["']?)[ \\t]*:`)
      let matched = false

      for (let i = startLineIdx; i < lines.length; i++) {
        const lineText = lines[i]!
        const blockMatch = blockRe.exec(lineText)
        if (blockMatch) {
          const indent = blockMatch[1]!.length
          if (i > startLineIdx && indent <= minIndent) {
            continue
          }
          const keyCol = lineText.indexOf(seg, indent)
          foundLine = i + 1
          foundCol = keyCol >= 0 ? keyCol + 1 : indent + 1
          startLineIdx = i
          minIndent = indent
          matched = true
          break
        }
        const inlineMatch = inlineRe.exec(lineText)
        if (inlineMatch) {
          const token = inlineMatch[1]!
          const tokenIdx = lineText.indexOf(token, inlineMatch.index)
          const keyIdx = lineText.indexOf(seg, tokenIdx >= 0 ? tokenIdx : inlineMatch.index)
          foundLine = i + 1
          foundCol = keyIdx >= 0 ? keyIdx + 1 : inlineMatch.index + 1
          startLineIdx = i
          matched = true
          break
        }
      }

      if (!matched) break
    }

    return foundLine !== undefined ? {line: foundLine, column: foundCol ?? 1} : {}
  }
}

function mapping(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function reservedSegment(name: string) {
  return /^(?:index|.*\.(?:html|txt))$|^(?:\.|__slug_)/i.test(name)
}

export function reservedRoot(name: string) {
  return (
    reservedSegment(name) ||
    name.toLowerCase() === ARTICLE_ROUTE_SEGMENT ||
    /^(?:404|assets|_next|feed\.xml|sitemap\.xml|comments\.json|community\.json|CNAME)$/i.test(name)
  )
}

const SECTION_ALLOWED_KEYS = ['kind', 'title', 'feed'] as const
const SECTION_KEY_HINTS: Readonly<Record<string, string>> = {
  type: 'kind',
  label: 'title',
  name: 'title',
  atom: 'feed',
  rss: 'feed',
}

export function contentSettings(
  obj: Record<string, unknown>,
  file: string,
  diagnostics: BuildDiagnostic[],
  locate?: FieldLocator,
): ContentSettings {
  const result: ContentSettings = {}
  const invalid = (field: string, message: string, locField = field) =>
    diagnostics.push({file, field, code: 'INVALID_SITE_CONFIG', message, ...locate?.(locField)})

  if (obj.sections !== undefined && obj.sections !== null) {
    result.sections = []
    const seenSections = new Set<string>()
    if (!mapping(obj.sections)) {
      invalid('sections', 'Expected a mapping of folder names to settings')
    } else {
      for (const [name, rawVal] of Object.entries(obj.sections)) {
        const field = 'sections.' + name
        const normalizedName = name.normalize('NFC')

        if (!name.trim() || name !== name.trim()) {
          invalid(field, `Section folder "${name}" must not be empty or have leading/trailing whitespace`)
          continue
        }
        if (!validateDecodedSegment(name).ok) {
          invalid(field, `Invalid section folder name "${name}" (must be a single valid path segment)`)
          continue
        }
        if (seenSections.has(normalizedName)) {
          invalid(field, `Duplicate section "${normalizedName}"`)
          continue
        }
        if (name !== ARTICLE_ROUTE_SEGMENT && reservedRoot(name)) {
          invalid(field, `Section folder "${name}" conflicts with a reserved site route`)
          continue
        }

        const value =
          rawVal === null || rawVal === undefined
            ? {kind: 'posts'}
            : typeof rawVal === 'string'
              ? {kind: rawVal.trim()}
              : rawVal

        if (!mapping(value)) {
          invalid(
            field,
            `Expected settings for section "${name}" (e.g. "posts", "projects", "tree", or "{ kind: posts, title, feed }")`,
          )
          continue
        }

        let hasSectionError = false
        for (const k of Object.keys(value)) {
          if (!SECTION_ALLOWED_KEYS.includes(k as (typeof SECTION_ALLOWED_KEYS)[number])) {
            const suggestion = suggestClosestKey(k, SECTION_ALLOWED_KEYS, SECTION_KEY_HINTS)
            const hint = suggestion ? `. Did you mean "${suggestion}"?` : ' (allowed: kind, title, feed)'
            invalid(field, `Unknown key "${k}" in ${field}${hint}`, `${field}.${k}`)
            hasSectionError = true
          }
        }

        const kind = value.kind === undefined || value.kind === null ? 'posts' : value.kind
        if (kind !== 'posts' && kind !== 'projects' && kind !== 'tree') {
          invalid(
            field,
            `Invalid kind "${String(kind)}" in ${field} (expected "posts", "projects" or "tree")`,
            `${field}.kind`,
          )
          hasSectionError = true
        } else if (kind !== 'posts' && name === ARTICLE_ROUTE_SEGMENT) {
          invalid(field, `The "posts" section cannot use kind "${kind}"`, `${field}.kind`)
          hasSectionError = true
        }

        const rawTitle = value.title !== null ? value.title : undefined
        if (rawTitle !== undefined && (typeof rawTitle !== 'string' || !rawTitle.trim())) {
          invalid(field, `"title" in ${field} must be a non-empty string`, `${field}.title`)
          hasSectionError = true
        }

        const rawFeed = value.feed !== null ? value.feed : undefined
        if (rawFeed !== undefined) {
          if (kind !== 'posts') {
            invalid(field, `"feed" is only supported on "posts" sections, not "${String(kind)}"`, `${field}.feed`)
            hasSectionError = true
          } else if (typeof rawFeed !== 'boolean') {
            invalid(field, `"feed" in ${field} must be a boolean`, `${field}.feed`)
            hasSectionError = true
          }
        }

        if (hasSectionError) continue

        seenSections.add(normalizedName)
        const resolvedKind = kind as Section['kind']
        result.sections.push({
          kind: resolvedKind,
          name,
          title:
            typeof rawTitle === 'string'
              ? rawTitle.trim()
              : (name.charAt(0).toUpperCase() + name.slice(1)).replace(/[-_]/g, ' '),
          ...(typeof rawTitle === 'string' ? {explicitTitle: true} : {}),
          feed: resolvedKind === 'posts' && (typeof rawFeed === 'boolean' ? rawFeed : true),
        })
      }
    }
  }

  if (obj.pages !== undefined && obj.pages !== null) {
    result.pages = []
    const seenPages = new Set<string>()
    if (!Array.isArray(obj.pages)) {
      invalid('pages', 'Expected a list of root Markdown filenames (e.g. ["about.md"])')
    } else {
      for (const rawName of obj.pages) {
        if (typeof rawName !== 'string' || !rawName.trim() || rawName !== rawName.trim()) {
          invalid('pages', 'Expected root Markdown filenames without surrounding whitespace in "pages"')
          continue
        }
        if (rawName.startsWith('/')) {
          const suggested = rawName.slice(1).endsWith('.md') ? rawName.slice(1) : `${rawName.slice(1)}.md`
          invalid('pages', `Entry "${rawName}" in "pages" must not start with "/" (use "${suggested}")`)
          continue
        }
        const name =
          !rawName.startsWith('.') && !rawName.includes('.') && validateDecodedSegment(rawName).ok
            ? `${rawName}.md`
            : rawName
        const normalized = name.normalize('NFC')
        if (!validateDecodedSegment(name).ok) {
          invalid('pages', `Entry "${rawName}" in "pages" must be a root filename, not a nested or relative path`)
        } else if (name.startsWith('.')) {
          invalid('pages', `Dotfile "${rawName}" cannot be published in "pages"`)
        } else if (!/\.md$/i.test(name)) {
          invalid('pages', `Entry "${rawName}" in "pages" must be a Markdown (.md) file`)
        } else if (/^index\.md$/i.test(name)) {
          invalid('pages', '"index.md" is reserved for directory indexes and cannot be listed in "pages"')
        } else if (seenPages.has(normalized)) {
          invalid('pages', `Duplicate page "${name}" in "pages"`)
        } else {
          seenPages.add(normalized)
          result.pages.push(name)
        }
      }
    }
  }

  if (obj.nav !== undefined && obj.nav !== null) {
    if (obj.nav === 'auto') {
      result.nav = 'auto'
    } else if (!Array.isArray(obj.nav)) {
      invalid('nav', 'Expected "auto" or an ordered list of site paths (e.g. ["/", "/posts", "/about"])')
    } else if (obj.nav.length === 0) {
      invalid('nav', 'Expected at least one navigation path, "auto", or omit nav for the default menu')
    } else {
      result.nav = []
      for (const item of obj.nav) {
        const entry = typeof item === 'string' ? {path: item} : item
        const rawLabel = mapping(entry) && entry.label !== null ? entry.label : undefined
        if (!mapping(entry)) {
          invalid('nav', 'Expected a site path string (e.g. "/about") or { path, label, icon } object')
          continue
        }
        const unknownNavKeys = Object.keys(entry).filter(k => k !== 'path' && k !== 'label' && k !== 'icon')
        if (unknownNavKeys.length > 0) {
          const badKey = unknownNavKeys[0]!
          const suggestion = suggestClosestKey(badKey, ['path', 'label', 'icon'], {
            href: 'path',
            url: 'path',
            title: 'label',
            name: 'label',
          })
          const hint = suggestion ? `. Did you mean "${suggestion}"?` : ' (allowed: path, label, icon)'
          invalid('nav', `Unknown key "${badKey}" in nav item${hint}`)
          continue
        }
        if (typeof entry.path !== 'string' || !entry.path.trim() || entry.path !== entry.path.trim()) {
          invalid('nav', 'Each nav item requires a non-empty "path" without surrounding whitespace')
        } else if (!entry.path.startsWith('/')) {
          invalid('nav', `Navigation path "${entry.path}" must start with "/" (use "/${entry.path}")`)
        } else if (rawLabel !== undefined && (typeof rawLabel !== 'string' || !rawLabel.trim())) {
          invalid('nav', `Navigation label for "${entry.path}" must be a non-empty string`)
        } else if (entry.icon !== undefined && (typeof entry.icon !== 'string' || !isNavigationIcon(entry.icon))) {
          invalid('nav', `Invalid Octicon "${typeof entry.icon === 'string' ? entry.icon : typeof entry.icon}" for "${entry.path}". Use an Octicon name such as "arrow-right".`)
        } else {
          result.nav.push({
            icon: entry.icon,
            path: entry.path.normalize('NFC'),
            label: typeof rawLabel === 'string' ? rawLabel.trim() : undefined,
          })
        }
      }
    }
  }
  return result
}

function formatUnknownNavMessage(path: string, hints?: NavigationDiagnosticHints): string {
  if (hints?.draftPaths?.has(path)) {
    return `Unknown navigation path ${path} (target document is marked draft: true)`
  }
  const unlistedFile = hints?.unlistedRootPages?.get(path.toLowerCase())
  if (unlistedFile) {
    return `Unknown navigation path ${path} (add "${unlistedFile}" to "pages" in ${hints?.file ?? 'slug.yml'} to publish it)`
  }
  return `Unknown navigation path ${path}`
}

export function validateNavigationTargets(
  validPaths: ReadonlySet<string>,
  nav: ContentSettings['nav'],
  diagnostics: BuildDiagnostic[],
  hints?: NavigationDiagnosticHints,
) {
  if (!nav || nav === 'auto') return
  const loc = hints?.locate?.('nav') ?? {}
  const filePart = hints?.file ? {file: hints.file} : {}
  const seen = new Set<string>()
  for (const {path} of nav) {
    if (path.length > 1 && path.endsWith('/')) {
      diagnostics.push({
        ...filePart,
        ...loc,
        field: 'nav',
        code: 'INVALID_NAV_TARGET',
        message: `Navigation path "${path}" must not end with "/" (use "${path.slice(0, -1)}")`,
      })
      continue
    }
    const encoded = path.split('/').map(encodePathSegment).join('/')
    if (seen.has(encoded)) {
      diagnostics.push({
        ...filePart,
        ...loc,
        field: 'nav',
        code: 'INVALID_NAV_TARGET',
        message: `Duplicate navigation path ${path}`,
      })
    } else if (!validPaths.has(path)) {
      diagnostics.push({
        ...filePart,
        ...loc,
        field: 'nav',
        code: 'INVALID_NAV_TARGET',
        message: formatUnknownNavMessage(path, hints),
      })
    } else {
      seen.add(encoded)
    }
  }
}

export function navigation(
  model: PublicationModel,
  nav: ContentSettings['nav'],
  diagnostics: BuildDiagnostic[],
  hints?: NavigationDiagnosticHints,
): NavigationItem[] {
  const destinations = new Map<string, NavigationItem>()
  const add = (path: string, label: string, count?: number, labelKey?: NavigationItem['labelKey']) =>
    destinations.set(path, {path: path.split('/').map(encodePathSegment).join('/'), label, count, labelKey})
  add('/', getMessages(model.site.lang).nav.home, undefined, 'home')
  for (const section of model.sections) {
    const index = model.pages.find(p => p.sectionIndex && p.section === section.name)
    const count = section.kind === 'posts'
      ? countPosts(model.articles.filter(a => a.section === section.name))
      : undefined
    add('/' + section.name, index?.title ?? section.title, count, section.titleKey)
  }
  const standalonePages = model.pages.filter(page => !page.sectionIndex)
  for (const doc of [...model.articles, ...standalonePages])
    add(doc.decodedPath.slice(model.site.decodedBasePath.length).replace(/\/$/, ''), doc.title)

  if (!nav || nav === 'auto') {
    const rootStandalonePages = standalonePages.filter(p => !p.section)
    const candidatePaths = [
      ...model.sections.map(s => '/' + s.name),
      ...rootStandalonePages.map(p => p.decodedPath.slice(model.site.decodedBasePath.length)),
    ]
    const seen = new Set<string>(['/'])
    const orderedCandidates: Array<{item: NavigationItem; decodedPath: string; naturalIndex: number}> = []
    for (const p of candidatePaths) {
      const target = destinations.get(p)
      if (target && !seen.has(target.path)) {
        seen.add(target.path)
        orderedCandidates.push({item: target, decodedPath: p, naturalIndex: orderedCandidates.length})
      }
    }
    const navOrder = hints?.navOrder
    if (navOrder && navOrder.size > 0) {
      orderedCandidates.sort((a, b) => {
        const orderA = navOrder.get(a.decodedPath)
        const orderB = navOrder.get(b.decodedPath)
        if (orderA !== undefined && orderB !== undefined && orderA !== orderB) return orderA - orderB
        if (orderA !== undefined && orderB === undefined) return -1
        if (orderA === undefined && orderB !== undefined) return 1
        return a.naturalIndex - b.naturalIndex
      })
    }
    return [destinations.get('/')!, ...orderedCandidates.map(c => c.item)]
  }

  const loc = hints?.locate?.('nav') ?? {}
  const filePart = hints?.file ? {file: hints.file} : {}
  const items: NavigationItem[] = []
  for (const {path, label, icon} of nav) {
    if (path.length > 1 && path.endsWith('/')) {
      diagnostics.push({
        ...filePart,
        ...loc,
        field: 'nav',
        code: 'INVALID_NAV_TARGET',
        message: `Navigation path "${path}" must not end with "/" (use "${path.slice(0, -1)}")`,
      })
      continue
    }
    const target = destinations.get(path)
    if (!target) {
      diagnostics.push({
        ...filePart,
        ...loc,
        field: 'nav',
        code: 'INVALID_NAV_TARGET',
        message: formatUnknownNavMessage(path, hints),
      })
    } else if (items.some(i => i.path === target.path)) {
      diagnostics.push({
        ...filePart,
        ...loc,
        field: 'nav',
        code: 'INVALID_NAV_TARGET',
        message: `Duplicate navigation path ${path}`,
      })
    } else {
      items.push({
        ...target,
        iconSvg: icon ? renderNavigationIcon(icon) : undefined,
        label: label ?? target.label,
        labelKey: label === undefined ? target.labelKey : undefined,
      })
    }
  }
  return items
}
