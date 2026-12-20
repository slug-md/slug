import {reservedSegment, type ContentSettings, type Section} from './sections'
import fs from 'node:fs'
import path from 'node:path'
import {ARTICLE_ROUTE_SEGMENT, stemFromMarkdownFilename, validateDecodedSegment} from '@slug/contract'
import {defaultSectionTitle} from '../lib/i18n'
import type {BuildDiagnostic} from './types'

export interface DiscoveredPostFile {
  generated?: boolean
  treeDir?: string
  section: string
  /** Content-root-relative POSIX path, e.g. "posts/First.MD" or "posts/hello/index.md" */
  sourcePath: string
  /** Exact filesystem path for reading */
  absolutePath: string
  /** Exact filename as stored on disk */
  filename: string
  sourceStem: string
  /** Content-root-relative POSIX bundle directory when admitted from `<section>/<dir>/index.md` */
  bundleDir?: string
}

export interface DiscoveryResult {
  posts: DiscoveredPostFile[]
  diagnostics: BuildDiagnostic[]
}

function isWithinRoot(rootRealPath: string, candidateRealPath: string): boolean {
  return candidateRealPath === rootRealPath || candidateRealPath.startsWith(`${rootRealPath}${path.sep}`)
}

type ContainedFileResult =
  | {ok: true; realPath: string}
  | {ok: false; reason: 'missing' | 'broken-symlink' | 'symlink-escape' | 'not-a-file'}

function resolveContainedRegularFile(
  rootRealPath: string,
  candidatePath: string,
  relativeLabel: string,
  diagnostics: BuildDiagnostic[],
): ContainedFileResult {
  let lstat: fs.Stats
  try {
    lstat = fs.lstatSync(candidatePath)
  } catch {
    return {ok: false, reason: 'missing'}
  }

  let realPath: string
  try {
    realPath = fs.realpathSync(candidatePath)
  } catch {
    if (lstat.isSymbolicLink()) {
      diagnostics.push({
        file: relativeLabel,
        code: 'BROKEN_SYMLINK',
        message: 'Symbolic link target does not exist or cannot be resolved',
      })
      return {ok: false, reason: 'broken-symlink'}
    }
    return {ok: false, reason: 'missing'}
  }

  if (!isWithinRoot(rootRealPath, realPath)) {
    diagnostics.push({
      file: relativeLabel,
      code: 'SYMLINK_ESCAPE',
      message: 'Symbolic link resolves outside the content checkout root',
    })
    return {ok: false, reason: 'symlink-escape'}
  }

  let targetStat: fs.Stats
  try {
    targetStat = fs.statSync(realPath)
  } catch {
    return {ok: false, reason: 'missing'}
  }

  if (!targetStat.isFile()) {
    return {ok: false, reason: 'not-a-file'}
  }

  return {ok: true, realPath}
}

function containsMarkdown(dir: string): boolean {
  return fs.readdirSync(dir, {withFileTypes: true}).some(entry => {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) return false
    return entry.isDirectory() ? containsMarkdown(path.join(dir, entry.name)) : /\.md$/i.test(entry.name)
  })
}

function sectionHasAdmittableMarkdown(dir: string): boolean {
  return fs.readdirSync(dir, {withFileTypes: true}).some(entry => {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) return false
    if (/\.md$/i.test(entry.name)) return entry.isFile()
    if (entry.isDirectory()) {
      try {
        return fs.readdirSync(path.join(dir, entry.name), {withFileTypes: true}).some(
          sub => /^index\.md$/i.test(sub.name) && sub.isFile(),
        )
      } catch {
        return false
      }
    }
    return false
  })
}

const CONVENTIONAL_OPTIONAL_SECTIONS: ReadonlyArray<{name: string; kind: 'posts' | 'projects'; feed: boolean}> = [
  {name: 'notes', kind: 'posts', feed: true},
  {name: 'projects', kind: 'projects', feed: false},
]

const CONVENTIONAL_ROOT_PAGES = ['projects.md', 'about.md', 'uses.md'] as const

/**
 * Fill in conventional root sections (`notes/`, `projects/`) and standalone pages
 * (`projects.md`, `about.md`, `uses.md`) when `slug.yml` omits `sections` or `pages`,
 * leaving repo-meta files like `README.md` unpublished by default.
 */
export function resolveEffectiveContentSettings(
  contentDir: string,
  configured: ContentSettings,
  siteLang = 'en',
): ContentSettings {
  if (!fs.existsSync(contentDir)) {
    return configured
  }
  let rootRealPath: string
  let rootEntries: fs.Dirent[]
  try {
    rootRealPath = fs.realpathSync(contentDir)
    rootEntries = fs.readdirSync(contentDir, {withFileTypes: true})
  } catch {
    return configured
  }

  let sections: Section[] | undefined = configured.sections
  if (sections === undefined) {
    const explicitPageStems = new Set(
      (configured.pages ?? []).map(p => p.replace(/\.md$/i, '').normalize('NFC').toLowerCase()),
    )
    const discoveredSections: Section[] = []
    for (const candidate of CONVENTIONAL_OPTIONAL_SECTIONS) {
      if (explicitPageStems.has(candidate.name)) continue
      const match = rootEntries.find(
        e => !e.name.startsWith('.') && e.name.toLowerCase() === candidate.name && e.isDirectory(),
      )
      if (!match) continue
      const fullPath = path.join(contentDir, match.name)
      try {
        const realPath = fs.realpathSync(fullPath)
        if (!isWithinRoot(rootRealPath, realPath) || !fs.statSync(realPath).isDirectory()) continue
        if (!sectionHasAdmittableMarkdown(realPath)) continue
        discoveredSections.push({
          name: match.name,
          kind: candidate.kind,
          title: defaultSectionTitle(match.name, siteLang),
          feed: candidate.feed,
        })
      } catch {
        // Ignore unreadable directories during conventional discovery
      }
    }
    if (discoveredSections.length > 0) {
      sections = discoveredSections
    }
  }

  let pages: string[] | undefined = configured.pages
  if (pages === undefined) {
    const sectionLowerNames = new Set([ARTICLE_ROUTE_SEGMENT, ...(sections ?? []).map(s => s.name.toLowerCase())])
    const discoveredPages: string[] = []
    for (const candidate of CONVENTIONAL_ROOT_PAGES) {
      const stemLower = candidate.slice(0, -3).toLowerCase()
      if (sectionLowerNames.has(stemLower)) continue
      const match = rootEntries.find(
        e => !e.name.startsWith('.') && e.name.toLowerCase() === candidate && e.isFile(),
      )
      if (!match) continue
      try {
        const realPath = fs.realpathSync(path.join(contentDir, match.name))
        if (!isWithinRoot(rootRealPath, realPath) || !fs.statSync(realPath).isFile()) continue
        discoveredPages.push(match.name)
      } catch {
        // Ignore unreadable files during conventional discovery
      }
    }
    if (discoveredPages.length > 0) {
      pages = discoveredPages
    }
  }

  return {
    ...configured,
    ...(sections !== undefined ? {sections} : {}),
    ...(pages !== undefined ? {pages} : {}),
  }
}

export function discoverContent(contentDir: string, settings: ContentSettings = {}): DiscoveryResult {
  const diagnostics: BuildDiagnostic[] = []
  const posts: DiscoveredPostFile[] = []

  if (!fs.existsSync(contentDir)) {
    diagnostics.push({
      code: 'MISSING_CONTENT_DIR',
      message: `Content directory does not exist: ${contentDir}`,
    })
    return {posts, diagnostics}
  }

  const rootRealPath = fs.realpathSync(contentDir)

  function admit(section: string, filename: string, treeDir?: string) {
    const sourcePath = section ? (treeDir ?? section) + '/' + filename : filename
    const absolutePath = path.join(contentDir, sourcePath)
    const contained = resolveContainedRegularFile(rootRealPath, absolutePath, sourcePath, diagnostics)
    if (!contained.ok) {
      if (!section && (contained.reason === 'missing' || contained.reason === 'not-a-file')) {
        diagnostics.push({file: sourcePath, code: 'MISSING_PAGE', message: 'Expected a root Markdown file'})
      } else if (section && /^index\.md$/i.test(filename) && contained.reason === 'not-a-file') {
        diagnostics.push({
          file: sourcePath,
          code: 'INVALID_SECTION_INDEX',
          message: 'Section index must be a regular Markdown file',
        })
      }
      return
    }
    const stem = stemFromMarkdownFilename(filename)
    if (!stem.ok) diagnostics.push({file: sourcePath, code: 'INVALID_STEM', message: stem.error.message})
    else
      posts.push({
        section: section.normalize('NFC'),
        sourcePath,
        absolutePath,
        filename,
        sourceStem: stem.value,
        ...(treeDir ? {treeDir} : {}),
      })
  }

  function discoverTree(section: string, folder: string) {
    const entries = fs.readdirSync(path.join(contentDir, folder), {withFileTypes: true})
    for (const entry of entries.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        const child = folder + '/' + entry.name
        if (!validateDecodedSegment(entry.name).ok || !entry.name.trim() || reservedSegment(entry.name)) {
          if (containsMarkdown(path.join(contentDir, child)))
            diagnostics.push({file: child, code: 'INVALID_STEM', message: 'Invalid or reserved folder name'})
          continue
        }
        discoverTree(section, child)
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        admit(section, entry.name, folder)
      }
    }
  }
  for (const filename of settings.pages ?? []) admit('', filename)
  const folders = new Set([ARTICLE_ROUTE_SEGMENT, ...(settings.sections ?? []).map(s => s.name)])
  for (const section of folders) {
    const dir = path.join(contentDir, section)
    const declared = settings.sections?.some(s => s.name === section)
    let dirLstat: fs.Stats
    try {
      dirLstat = fs.lstatSync(dir)
    } catch {
      if (declared) diagnostics.push({file: section, code: 'MISSING_SECTION', message: 'Expected a section directory'})
      continue
    }
    let dirReal: string
    try {
      dirReal = fs.realpathSync(dir)
    } catch {
      if (dirLstat.isSymbolicLink()) {
        diagnostics.push({
          file: section,
          code: 'BROKEN_SYMLINK',
          message: 'Symbolic link target does not exist or cannot be resolved',
        })
      } else if (declared) {
        diagnostics.push({file: section, code: 'MISSING_SECTION', message: 'Expected a section directory'})
      }
      continue
    }
    if (!isWithinRoot(rootRealPath, dirReal)) {
      diagnostics.push({
        file: section,
        code: 'SYMLINK_ESCAPE',
        message: 'Section resolves outside the content checkout root',
      })
      continue
    }
    if (!fs.statSync(dirReal).isDirectory()) {
      if (declared) diagnostics.push({file: section, code: 'MISSING_SECTION', message: 'Expected a section directory'})
      continue
    }
    if (settings.sections?.some(s => s.name === section && s.kind === 'tree')) {
      if (dirLstat.isSymbolicLink())
        diagnostics.push({
          file: section,
          code: 'INVALID_SECTION',
          message: 'Tree sections cannot follow symbolic links',
        })
      else discoverTree(section, section)
      continue
    }
    const entries = fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))
    if (
      settings.sections?.some(s => s.name === section && s.kind === 'projects') &&
      !entries.some(e => /^index\.md$/i.test(e.name))
    ) {
      posts.push({
        section: section.normalize('NFC'),
        sourcePath: section + '/index.md',
        absolutePath: path.join(dir, 'index.md'),
        sourceStem: 'index',
        filename: 'index.md',
        generated: true,
      })
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (/\.md$/i.test(entry.name)) {
        admit(section, entry.name)
        continue
      }
      if (entry.isDirectory()) {
        const subDir = path.join(dir, entry.name)
        const subEntries = fs.readdirSync(subDir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))
        const indexEntry = subEntries.find(e => /^index\.md$/i.test(e.name))
        if (indexEntry) {
          const bundleSourcePath = `${section}/${entry.name}/${indexEntry.name}`
          const contained = resolveContainedRegularFile(
            rootRealPath,
            path.join(subDir, indexEntry.name),
            bundleSourcePath,
            diagnostics,
          )
          if (contained.ok) {
            const hasExtraMarkdown = subEntries.some(e => {
              if (e === indexEntry || e.name.startsWith('.') || e.isSymbolicLink()) return false
              return e.isDirectory() ? containsMarkdown(path.join(subDir, e.name)) : /\.md$/i.test(e.name)
            })
            if (hasExtraMarkdown) {
              diagnostics.push({
                file: `${section}/${entry.name}`,
                code: 'NESTED_MARKDOWN',
                message:
                  'Page bundles support a single index.md document. Move additional Markdown files out of this folder.',
              })
            }
            const stem = validateDecodedSegment(entry.name, 'stem')
            if (!stem.ok) {
              diagnostics.push({file: bundleSourcePath, code: 'INVALID_STEM', message: stem.error.message})
            } else {
              posts.push({
                section: section.normalize('NFC'),
                sourcePath: bundleSourcePath,
                absolutePath: path.join(subDir, indexEntry.name),
                filename: indexEntry.name,
                sourceStem: stem.value,
                bundleDir: `${section}/${entry.name}`,
              })
            }
          } else if (contained.reason === 'not-a-file') {
            diagnostics.push({
              file: bundleSourcePath,
              code: 'NESTED_MARKDOWN',
              message: 'Bundle index.md must be a regular Markdown file',
            })
          }
          continue
        }
        if (section !== ARTICLE_ROUTE_SEGMENT && containsMarkdown(subDir)) {
          diagnostics.push({
            file: section + '/' + entry.name,
            code: 'NESTED_MARKDOWN',
            message: 'Only direct Markdown children or page bundles (<slug>/index.md) are supported.',
          })
        }
      }
    }
  }
  return {posts, diagnostics}
}
