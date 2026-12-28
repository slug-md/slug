import {
  contentSettings,
  createTextFieldLocator,
  suggestClosestKey,
  type ContentSettings,
  type FieldLocation,
  type FieldLocator,
} from './sections'
import type {CommentInputPosition, CommentSortOrder} from '@slug/contract'
import fs from 'node:fs'
import path from 'node:path'
import {VFile} from 'vfile'
import {matter} from 'vfile-matter'
import type {BuildDiagnostic} from './types'

export interface RepoSiteConfig extends ContentSettings {
  title?: string
  lang?: string
  timezone?: string
  baseUrl?: string
  license?: string
  licenseUrl?: string
  community?: boolean
  comments?: boolean | 'auto'
  commentsOrigin?: string
  discussionCategory?: string
  commentsInputPosition?: CommentInputPosition
  commentsDefaultOrder?: CommentSortOrder
}

const BCP47_ASCII_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/
const CNAME_DOMAIN_RE = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/
const CONFIG_FILENAMES = ['slug.yml', 'slug.yaml', 'slug.json'] as const

const TOP_LEVEL_ALLOWED_KEYS = [
  '$schema',
  'sections',
  'pages',
  'nav',
  'title',
  'lang',
  'timezone',
  'baseUrl',
  'license',
  'licenseUrl',
  'community',
  'comments',
  'commentsOrigin',
  'discussionCategory',
] as const

const TOP_LEVEL_KEY_HINTS: Readonly<Record<string, string>> = {
  url: 'baseUrl',
  siteUrl: 'baseUrl',
  siteurl: 'baseUrl',
  'base-url': 'baseUrl',
  base_url: 'baseUrl',
  language: 'lang',
  locale: 'lang',
  tz: 'timezone',
  timeZone: 'timezone',
  'comments-origin': 'commentsOrigin',
  comments_origin: 'commentsOrigin',
  'discussion-category': 'discussionCategory',
  discussion_category: 'discussionCategory',
  'license-url': 'licenseUrl',
  license_url: 'licenseUrl',
  navigation: 'nav',
  menu: 'nav',
  inputPosition: 'comments.inputPosition',
  inputposition: 'comments.inputPosition',
  commentsInputPosition: 'comments.inputPosition',
  commentsinputposition: 'comments.inputPosition',
  defaultCommentOrder: 'comments.defaultCommentOrder',
  defaultcommentorder: 'comments.defaultCommentOrder',
  commentsDefaultOrder: 'comments.defaultCommentOrder',
  commentsdefaultorder: 'comments.defaultCommentOrder',
}

const LICENSE_OBJECT_ALLOWED_KEYS = ['name', 'url'] as const
const LICENSE_KEY_HINTS: Readonly<Record<string, string>> = {
  spdx: 'name',
  spdxId: 'name',
  id: 'name',
  label: 'name',
  title: 'name',
  link: 'url',
  href: 'url',
  licenseUrl: 'url',
}

const COMMENTS_OBJECT_ALLOWED_KEYS = [
  'enabled',
  'origin',
  'category',
  'inputPosition',
  'defaultCommentOrder',
] as const
const COMMENTS_KEY_HINTS: Readonly<Record<string, string>> = {
  enable: 'enabled',
  commentsOrigin: 'origin',
  'comments-origin': 'origin',
  url: 'origin',
  host: 'origin',
  discussionCategory: 'category',
  'discussion-category': 'category',
  position: 'inputPosition',
  order: 'defaultCommentOrder',
  sort: 'defaultCommentOrder',
  defaultOrder: 'defaultCommentOrder',
  commentsDefaultOrder: 'defaultCommentOrder',
}

function isWithinRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(`${rootReal}${path.sep}`)
}

export function validateLanguageTag(
  raw: string,
  file?: string,
  field = 'lang',
  loc?: FieldLocation,
): {ok: true; lang: string} | {ok: false; error: BuildDiagnostic} {
  const trimmed = raw.trim()
  if (!trimmed || !BCP47_ASCII_RE.test(trimmed)) {
    return {
      ok: false,
      error: {
        ...(file ? {file} : {}),
        ...loc,
        field,
        code: 'INVALID_LANG',
        message: `Invalid BCP 47 language tag "${raw}" (expected tags such as "en", "zh-CN", or "ja")`,
      },
    }
  }
  try {
    const [canonical] = Intl.getCanonicalLocales(trimmed)
    if (!canonical) {
      throw new Error('Empty canonical locale')
    }
    return {ok: true, lang: canonical}
  } catch {
    return {
      ok: false,
      error: {
        ...(file ? {file} : {}),
        ...loc,
        field,
        code: 'INVALID_LANG',
        message: `Invalid BCP 47 language tag "${raw}"`,
      },
    }
  }
}

export function readRootCnameBaseUrl(contentDir: string): string | null {
  if (!fs.existsSync(contentDir)) return null
  let rootReal: string
  try {
    rootReal = fs.realpathSync(contentDir)
  } catch {
    return null
  }

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(contentDir, {withFileTypes: true})
  } catch {
    return null
  }

  const cnameEntry = entries.find(e => e.name === 'CNAME') ?? entries.find(e => /^cname$/i.test(e.name))
  if (!cnameEntry) return null

  const candidate = path.join(contentDir, cnameEntry.name)
  try {
    const realPath = fs.realpathSync(candidate)
    if (!isWithinRoot(rootReal, realPath) || !fs.statSync(realPath).isFile()) {
      return null
    }
    const raw = fs.readFileSync(realPath, 'utf-8')
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const withoutTrailingDot = line.endsWith('.') ? line.slice(0, -1) : line
      if (CNAME_DOMAIN_RE.test(withoutTrailingDot)) {
        return `https://${withoutTrailingDot.toLowerCase()}`
      }
      return null
    }
  } catch {
    return null
  }
  return null
}

function extractParseErrorLocation(err: unknown, rawText: string, isJson: boolean): FieldLocation {
  if (!isJson && err && typeof err === 'object' && 'linePos' in err && Array.isArray(err.linePos) && err.linePos.length > 0) {
    const startRaw = err.linePos[0] as {line?: number; col?: number} | undefined
    if (typeof startRaw?.line === 'number' && typeof startRaw?.col === 'number') {
      // `parseConfigText` prepends `---\n` when wrapping YAML unless a leading `---` was stripped
      return {line: Math.max(1, startRaw.line - 1), column: startRaw.col}
    }
  }
  if (isJson && err instanceof Error) {
    const posMatch = /position\s+(\d+)/i.exec(err.message)
    if (posMatch) {
      const offset = Number.parseInt(posMatch[1]!, 10)
      const withoutBom = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText
      const prefix = withoutBom.slice(0, Math.max(0, offset))
      const lines = prefix.split(/\r\n|\r|\n/)
      return {line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1}
    }
  }
  return {line: 1, column: 1}
}

function parseConfigText(filename: string, rawText: string): unknown {
  const withoutBom = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText
  if (filename.toLowerCase().endsWith('.json')) {
    return JSON.parse(withoutBom)
  }
  const normalized = withoutBom.replace(/\r\n?/g, '\n')
  const withoutStart = normalized.replace(/^(?:[ \t]*(?:#[^\n]*)?\n)*---(?:[ \t]*(?:#[^\n]*)?)(?:\n|$)/, '')
  const body = withoutStart.replace(/(?:\n|^)\.\.\.(?:[ \t]*(?:#[^\n]*)?)(?:\n[ \t]*(?:#[^\n]*)?)*$/, '')
  const wrapped = new VFile({path: filename, value: `---\n${body}\n---\n`})
  matter(wrapped, {strip: true, yaml: {schema: 'core'}})
  if (String(wrapped).trim().length > 0) {
    throw new Error(`Multiple YAML documents or embedded "---" markers are not supported in ${filename}`)
  }
  return wrapped.data.matter ?? {}
}

export interface SiteSettings {
  config: RepoSiteConfig
  diagnostics: BuildDiagnostic[]
  file?: string
  locate?: FieldLocator
}

export function loadRepositorySiteConfig(contentDir: string, inline?: string): SiteSettings {
  const file = loadFileSettings(contentDir)
  if (!inline?.trim()) return file
  const input = parseSettings('Action config', () => inline)
  const overrides = Object.fromEntries(Object.entries(input.config).filter(([, value]) => value !== undefined))
  return {
    ...input,
    config: {...file.config, ...overrides},
    diagnostics: [...file.diagnostics, ...input.diagnostics],
  }
}

function loadFileSettings(contentDir: string): SiteSettings {
  const diagnostics: BuildDiagnostic[] = []
  if (!fs.existsSync(contentDir)) {
    return {config: {}, diagnostics}
  }

  let rootReal: string
  try {
    rootReal = fs.realpathSync(contentDir)
  } catch {
    return {config: {}, diagnostics}
  }

  const found: string[] = []
  for (const name of CONFIG_FILENAMES) {
    const candidate = path.join(contentDir, name)
    try {
      fs.lstatSync(candidate)
      found.push(name)
    } catch {
      // File not present
    }
  }

  if (found.length === 0) {
    return {config: {}, diagnostics}
  }

  if (found.length > 1) {
    diagnostics.push({
      file: found.join(', '),
      code: 'DUPLICATE_SITE_CONFIG',
      message: `Multiple site configuration files found (${found.join(' and ')}); keep only one`,
    })
    return {config: {}, diagnostics}
  }

  const filename = found[0]!
  const candidate = path.join(contentDir, filename)
  let realPath: string
  try {
    realPath = fs.realpathSync(candidate)
  } catch {
    diagnostics.push({
      file: filename,
      code: 'BROKEN_SYMLINK',
      message: 'Site configuration symlink target cannot be resolved',
    })
    return {config: {}, diagnostics, file: filename}
  }

  if (!isWithinRoot(rootReal, realPath)) {
    diagnostics.push({
      file: filename,
      code: 'SYMLINK_ESCAPE',
      message: 'Site configuration file resolves outside the content checkout root',
    })
    return {config: {}, diagnostics, file: filename}
  }

  return parseSettings(filename, () => fs.readFileSync(realPath, 'utf-8'))
}

function parseSettings(filename: string, read: () => string): SiteSettings {
  const diagnostics: BuildDiagnostic[] = []
  let rawText = ''
  let parsed: unknown
  try {
    rawText = read()
    parsed = parseConfigText(filename, rawText)
  } catch (err) {
    const loc = extractParseErrorLocation(err, rawText, filename.toLowerCase().endsWith('.json'))
    diagnostics.push({
      file: filename,
      ...loc,
      code: 'INVALID_SITE_CONFIG',
      message: `Failed to parse ${filename}: ${err instanceof Error ? err.message : String(err)}`,
    })
    return {config: {}, diagnostics, file: filename}
  }

  const locate = createTextFieldLocator(rawText)

  if (parsed === null || parsed === undefined) {
    return {config: {}, diagnostics, file: filename, locate}
  }

  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    diagnostics.push({
      file: filename,
      line: 1,
      column: 1,
      code: 'INVALID_SITE_CONFIG',
      message: `${filename} must contain a mapping/object`,
    })
    return {config: {}, diagnostics, file: filename, locate}
  }

  const obj = parsed as Record<string, unknown>
  const allowedKeys = new Set<string>(TOP_LEVEL_ALLOWED_KEYS)

  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      if (key === 'drafts') {
        diagnostics.push({
          file: filename,
          ...locate(key),
          field: key,
          code: 'INVALID_SITE_CONFIG',
          message: 'Remove "drafts" from site settings. Use --drafts locally or the Action inputs drafts: true and upload: false.',
        })
        continue
      }
      const suggestion = suggestClosestKey(key, TOP_LEVEL_ALLOWED_KEYS, TOP_LEVEL_KEY_HINTS)
      const hint = suggestion ? `. Did you mean "${suggestion}"?` : ''
      diagnostics.push({
        file: filename,
        ...locate(key),
        field: key,
        code: 'INVALID_SITE_CONFIG',
        message: `Unknown configuration key "${key}" in ${filename}${hint}`,
      })
    }
  }

  if (obj.$schema !== undefined && obj.$schema !== null && typeof obj.$schema !== 'string') {
    diagnostics.push({
      file: filename,
      ...locate('$schema'),
      field: '$schema',
      code: 'INVALID_SITE_CONFIG',
      message: '"$schema" must be a string',
    })
  }

  const config: RepoSiteConfig = contentSettings(obj, filename, diagnostics, locate)

  const readOptionalString = (
    key: 'title' | 'lang' | 'timezone' | 'baseUrl' | 'licenseUrl' | 'commentsOrigin' | 'discussionCategory',
  ) => {
    const val = obj[key]
    if (val === undefined || val === null) return undefined
    if (typeof val !== 'string') {
      diagnostics.push({
        file: filename,
        ...locate(key),
        field: key,
        code: 'INVALID_SITE_CONFIG',
        message: `"${key}" must be a string`,
      })
      return undefined
    }
    const trimmed = val.trim()
    return trimmed || undefined
  }

  config.title = readOptionalString('title')
  config.lang = readOptionalString('lang')
  config.timezone = readOptionalString('timezone')
  config.baseUrl = readOptionalString('baseUrl')
  config.licenseUrl = readOptionalString('licenseUrl')
  config.commentsOrigin = readOptionalString('commentsOrigin')
  config.discussionCategory = readOptionalString('discussionCategory')

  if (obj.license !== undefined && obj.license !== null) {
    if (typeof obj.license === 'string') {
      const trimmed = obj.license.trim()
      if (trimmed) config.license = trimmed
    } else if (typeof obj.license === 'object' && !Array.isArray(obj.license)) {
      const licObj = obj.license as Record<string, unknown>
      for (const k of Object.keys(licObj)) {
        if (!LICENSE_OBJECT_ALLOWED_KEYS.includes(k as (typeof LICENSE_OBJECT_ALLOWED_KEYS)[number])) {
          const suggestion = suggestClosestKey(k, LICENSE_OBJECT_ALLOWED_KEYS, LICENSE_KEY_HINTS)
          const hint = suggestion ? `. Did you mean "${suggestion}"?` : ' (allowed: name, url)'
          diagnostics.push({
            file: filename,
            ...locate(`license.${k}`),
            field: `license.${k}`,
            code: 'INVALID_SITE_CONFIG',
            message: `Unknown configuration key "license.${k}" in ${filename}${hint}`,
          })
        }
      }
      if (typeof licObj.name === 'string' && licObj.name.trim()) {
        config.license = licObj.name.trim()
      } else {
        diagnostics.push({
          file: filename,
          ...locate('license.name'),
          field: 'license.name',
          code: 'INVALID_SITE_CONFIG',
          message: '"license.name" must be a non-empty string',
        })
      }
      if (licObj.url !== undefined && licObj.url !== null) {
        if (typeof licObj.url === 'string') {
          if (licObj.url.trim()) config.licenseUrl = licObj.url.trim()
        } else {
          diagnostics.push({
            file: filename,
            ...locate('license.url'),
            field: 'license.url',
            code: 'INVALID_SITE_CONFIG',
            message: '"license.url" must be a string',
          })
        }
      }
    } else {
      diagnostics.push({
        file: filename,
        ...locate('license'),
        field: 'license',
        code: 'INVALID_SITE_CONFIG',
        message: '"license" must be an SPDX/label string or { name, url } object',
      })
    }
  }

  if (obj.community !== undefined) {
    if (typeof obj.community === 'boolean') config.community = obj.community
    else {
      diagnostics.push({
        file: filename,
        ...locate('community'),
        field: 'community',
        code: 'INVALID_SITE_CONFIG',
        message: 'Set "community" to true or false',
      })
    }
  }

  if (obj.comments !== undefined && obj.comments !== null) {
    if (typeof obj.comments === 'boolean') {
      config.comments = obj.comments
    } else if (typeof obj.comments === 'string') {
      const trimmed = obj.comments.trim()
      if (trimmed === 'auto') config.comments = 'auto'
      else if (trimmed) {
        config.comments = true
        config.commentsOrigin = config.commentsOrigin ?? trimmed
      }
    } else if (typeof obj.comments === 'object' && !Array.isArray(obj.comments)) {
      const cObj = obj.comments as Record<string, unknown>
      for (const k of Object.keys(cObj)) {
        if (!COMMENTS_OBJECT_ALLOWED_KEYS.includes(k as (typeof COMMENTS_OBJECT_ALLOWED_KEYS)[number])) {
          const suggestion = suggestClosestKey(k, COMMENTS_OBJECT_ALLOWED_KEYS, COMMENTS_KEY_HINTS)
          const hint = suggestion
            ? `. Did you mean "${suggestion}"?`
            : ' (allowed: enabled, origin, category, inputPosition, defaultCommentOrder)'
          diagnostics.push({
            file: filename,
            ...locate(`comments.${k}`),
            field: `comments.${k}`,
            code: 'INVALID_SITE_CONFIG',
            message: `Unknown configuration key "comments.${k}" in ${filename}${hint}`,
          })
        }
      }
      if (cObj.enabled !== undefined && cObj.enabled !== 'auto' && typeof cObj.enabled !== 'boolean') {
        diagnostics.push({
          file: filename,
          ...locate('comments.enabled'),
          field: 'comments.enabled',
          code: 'INVALID_SITE_CONFIG',
          message: '"comments.enabled" must be a boolean or "auto"',
        })
      }
      if (cObj.origin !== undefined && cObj.origin !== null && typeof cObj.origin !== 'string') {
        diagnostics.push({
          file: filename,
          ...locate('comments.origin'),
          field: 'comments.origin',
          code: 'INVALID_SITE_CONFIG',
          message: '"comments.origin" must be a string',
        })
      }
      if (cObj.category !== undefined && cObj.category !== null && typeof cObj.category !== 'string') {
        diagnostics.push({
          file: filename,
          ...locate('comments.category'),
          field: 'comments.category',
          code: 'INVALID_SITE_CONFIG',
          message: '"comments.category" must be a string',
        })
      }
      if (cObj.inputPosition !== undefined && cObj.inputPosition !== null) {
        if (cObj.inputPosition !== 'top' && cObj.inputPosition !== 'bottom') {
          diagnostics.push({
            file: filename,
            ...locate('comments.inputPosition'),
            field: 'comments.inputPosition',
            code: 'INVALID_SITE_CONFIG',
            message: '"comments.inputPosition" must be "top" or "bottom"',
          })
        } else {
          config.commentsInputPosition = cObj.inputPosition
        }
      }
      if (cObj.defaultCommentOrder !== undefined && cObj.defaultCommentOrder !== null) {
        if (cObj.defaultCommentOrder !== 'oldest' && cObj.defaultCommentOrder !== 'newest') {
          diagnostics.push({
            file: filename,
            ...locate('comments.defaultCommentOrder'),
            field: 'comments.defaultCommentOrder',
            code: 'INVALID_SITE_CONFIG',
            message: '"comments.defaultCommentOrder" must be "oldest" or "newest"',
          })
        } else {
          config.commentsDefaultOrder = cObj.defaultCommentOrder
        }
      }
      const origin = typeof cObj.origin === 'string' ? cObj.origin.trim() || undefined : undefined
      const category = typeof cObj.category === 'string' ? cObj.category.trim() || undefined : undefined
      if (origin) config.commentsOrigin = config.commentsOrigin ?? origin
      if (category) config.discussionCategory = config.discussionCategory ?? category
      if (typeof cObj.enabled === 'boolean' || cObj.enabled === 'auto') config.comments = cObj.enabled
      else if (config.commentsOrigin) config.comments = true
    } else {
      diagnostics.push({
        file: filename,
        ...locate('comments'),
        field: 'comments',
        code: 'INVALID_SITE_CONFIG',
        message:
          '"comments" must be a boolean, HTTPS origin string, or { enabled, origin, category, inputPosition, defaultCommentOrder } object',
      })
    }
  } else if (config.commentsOrigin) {
    config.comments = true
  }

  return {config, diagnostics, file: filename, locate}
}
