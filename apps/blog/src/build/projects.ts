import path from 'node:path'
import {lookupPublicRepositories, type OctokitLike} from './github-profile'
import {suggestClosestKey, type FieldLocator} from './sections'
import type {BuildDiagnostic, PageRecord, ProjectRecord, PublicationModel} from './types'

export interface ProjectInput {
  repo?: string
  page?: string
  url?: string
  demo?: string
  title?: string
  description?: string
}
export interface ProjectFields {
  projects?: ProjectInput[]
  repo?: string
  demo?: string
  order?: number
  locate?: FieldLocator
}
export interface ProjectEntry {
  title: string
  description?: string
  href: string
  repository?: ProjectRecord
  demo?: string
}

const PROJECT_ALLOWED_KEYS = ['repo', 'page', 'url', 'demo', 'title', 'description'] as const
const PROJECT_KEY_HINTS: Readonly<Record<string, string>> = {
  repository: 'repo',
  github: 'repo',
  link: 'url',
  href: 'url',
  live: 'demo',
  preview: 'demo',
  summary: 'description',
  excerpt: 'description',
  path: 'page',
  file: 'page',
  doc: 'page',
}

function https(value: string) {
  try {
    const u = new URL(value)
    return /^https:\/\//i.test(value) && u.protocol === 'https:' && !u.username && !u.password
  } catch {
    return false
  }
}

function normalizeRepoInput(raw: string): string {
  const ghUrlMatch = /^https:\/\/(?:www\.)?github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+?)\/?$/i.exec(raw)
  if (!ghUrlMatch) return raw
  const slug = ghUrlMatch[1]!
  return slug.toLowerCase().endsWith('.git') && slug.length > 4 ? slug.slice(0, -4) : slug
}

function normalizePageInput(raw: string): string | null {
  if (!raw || raw.includes('\\') || raw === '/') return null
  const base = path.posix.basename(raw)
  if (!base || base === '.' || base === '..') return null
  const withExt = /\.[a-z0-9]+$/i.test(base) ? raw : `${raw}.md`
  if (!/\.md$/i.test(withExt)) return null
  if (withExt.startsWith('/')) {
    const rel = path.posix.normalize(withExt.slice(1))
    if (!rel || rel === '.' || rel.startsWith('../') || rel === '..') return null
    return `/${rel}`
  }
  return withExt
}

export function projectFields(
  file: string,
  raw: unknown,
  role: 'tree' | 'page' | 'index' | 'post-index' | 'detail' | 'post',
  diagnostics: BuildDiagnostic[],
  locate?: FieldLocator,
): ProjectFields {
  const data = (raw ?? {}) as Record<string, unknown>
  const result: ProjectFields = {locate}
  const error = (field: string, message: string, locField = field) =>
    diagnostics.push({file, field, code: 'INVALID_PROJECT', message, ...locate?.(locField)})

  function parse(value: unknown, field: string): ProjectInput {
    const input: ProjectInput = {}
    const normalizedValue =
      typeof value === 'string' && value.trim()
        ? !/^https?:\/\//i.test(value.trim()) && /\.md$/i.test(value.trim())
          ? {page: value.trim()}
          : {repo: value.trim()}
        : value
    if (!normalizedValue || typeof normalizedValue !== 'object' || Array.isArray(normalizedValue)) {
      error(field, 'Expected a project mapping or repo/page shorthand string')
      return input
    }
    for (const [key, v] of Object.entries(normalizedValue)) {
      if (!PROJECT_ALLOWED_KEYS.includes(key as (typeof PROJECT_ALLOWED_KEYS)[number])) {
        const suggestion = suggestClosestKey(key, PROJECT_ALLOWED_KEYS, PROJECT_KEY_HINTS)
        const hint = suggestion
          ? `. Did you mean "${suggestion}"?`
          : ' (allowed: repo, page, url, demo, title, description)'
        error(`${field}.${key}`, `Unknown project field "${key}"${hint}`)
        continue
      }
      if (typeof v !== 'string' || !v.trim()) {
        error(`${field}.${key}`, `"${key}" must be a non-empty string`)
        continue
      }
      const text = v.trim()
      if (key === 'repo') {
        const repoRef = normalizeRepoInput(text)
        if (!/^(?:[a-z0-9-]+\/)?[a-z0-9_.-]+$/i.test(repoRef) || /(^|\/)\.{1,2}$/.test(repoRef)) {
          error(`${field}.repo`, 'Expected name, owner/name, or https://github.com/owner/name')
        } else {
          input.repo = repoRef
        }
      } else if (key === 'demo' || key === 'url') {
        if (!https(text)) {
          error(`${field}.${key}`, 'Expected an HTTPS URL without credentials')
        } else {
          input[key] = text
        }
      } else if (key === 'page') {
        const pageRef = normalizePageInput(text)
        if (!pageRef) {
          error(`${field}.page`, 'Expected a relative or root-relative Markdown (.md) path')
        } else {
          input.page = pageRef
        }
      } else {
        input[key as 'title' | 'description'] = text
      }
    }
    return input
  }

  if (data.projects !== undefined && data.projects !== null) {
    if ((role !== 'page' && role !== 'index') || !Array.isArray(data.projects))
      error('projects', 'Use an array on a standalone page or project index')
    else
      result.projects = data.projects.map((item, i) => {
        const field = 'projects[' + i + ']'
        const input = parse(item, field)
        if (!input.repo && !input.page && !input.url) error(field, 'Supply repo, page or url', 'projects')
        if (input.page && input.url) error(field, 'Use demo for a secondary link alongside page', 'projects')
        if (input.url && !input.repo && !input.title) error(field, 'An external project needs a title', 'projects')
        return input
      })
  }
  const hasRepo = data.repo !== undefined && data.repo !== null
  const hasDemo = data.demo !== undefined && data.demo !== null
  const hasOrder = data.order !== undefined && data.order !== null
  if (hasRepo || hasDemo) {
    const locKey = hasRepo ? 'repo' : 'demo'
    if (role !== 'detail') error('project', 'repo and demo belong to a project detail document', locKey)
    else {
      if (hasRepo) result.repo = parse({repo: data.repo}, 'project').repo
      if (hasDemo) result.demo = parse({demo: data.demo}, 'project').demo
    }
  }
  if (hasOrder) {
    if (role === 'post') {
      error('order', 'order belongs to a tree document, project detail, section index, or standalone page', 'order')
    } else if (!Number.isSafeInteger(data.order)) {
      error('order', 'Use an integer', 'order')
    } else {
      result.order = data.order as number
    }
  }
  return result
}

export async function resolveProjects(
  model: PublicationModel,
  fields: Map<string, ProjectFields>,
  diagnostics: BuildDiagnostic[],
  warnings: string[],
  remote?: {token?: string; octokit?: OctokitLike},
) {
  const docs = new Map([...model.articles, ...model.pages].map(d => [d.sourcePath.normalize('NFC'), d]))
  const owner = model.site.profile.login || model.site.owner
  const key = (ref: string) => (ref.includes('/') || !owner ? ref : owner + '/' + ref).toLowerCase()
  const repos = new Map<string, ProjectRecord>()
  for (const repo of [...model.repositories, ...model.showcase.items]) {
    const fullName = repo.url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/?$/i)?.[1]
    if (fullName) repos.set(key(fullName), repo)
  }
  const missing = new Set<string>()
  for (const fm of fields.values()) {
    for (const {repo} of [fm, ...(fm.projects ?? [])]) if (repo && !repos.has(key(repo))) missing.add(key(repo))
  }
  if (remote && missing.size) {
    for (const [name, repo] of await lookupPublicRepositories([...missing], remote)) repos.set(name, repo)
  }
  const unavailable = new Set<string>()
  function normalizeHrefForDedup(href: string): string {
    if (href.startsWith('/')) return href
    try {
      const parsed = new URL(href)
      const normalized = parsed.href
      return normalized.endsWith('/') && parsed.pathname !== '/' ? normalized.slice(0, -1) : normalized
    } catch {
      return href
    }
  }
  function resolve(
    input: ProjectInput,
    listing: PageRecord,
    field: string,
    detail?: PageRecord,
  ): {entry: ProjectEntry; repoKey?: string} | undefined {
    const listingLocate = fields.get(listing.sourcePath)?.locate
    const fail = (message: string) => {
      diagnostics.push({
        file: listing.sourcePath,
        field,
        code: 'INVALID_PROJECT',
        message,
        ...listingLocate?.(field.startsWith('projects[') ? 'projects' : field),
      })
    }
    let target = detail
    if (input.page) {
      const resolvedRel = input.page.startsWith('/')
        ? path.posix.normalize(input.page.slice(1))
        : path.posix.join(path.posix.dirname(listing.sourcePath), input.page)
      const source = resolvedRel.normalize('NFC')
      target =
        docs.get(source) ??
        (/\.md$/i.test(source) && !/(?:^|\/)index\.md$/i.test(source)
          ? docs.get(source.replace(/\.md$/i, '/index.md'))
          : undefined)
      if (!target || target === listing) {
        fail('Expected another published Markdown document at ' + source)
        return
      }
    }
    const inherited = target ? fields.get(target.sourcePath) : undefined
    if (input.repo && inherited?.repo && key(input.repo) !== key(inherited.repo)) {
      fail('Repository conflicts with ' + target?.sourcePath)
      return
    }
    const ref = input.repo ?? inherited?.repo
    const repoKey = ref ? key(ref) : undefined
    const repository = repoKey ? repos.get(repoKey) : undefined
    const href = target?.encodedPath.slice(model.site.encodedBasePath.length) ?? input.url ?? repository?.url
    const title = input.title ?? target?.title ?? repository?.name
    if (!href || !title) {
      fail('Public repository unavailable: ' + ref + '. Supply a page or a titled URL as a fallback.')
      return
    }
    if (repoKey && !repository && !unavailable.has(repoKey)) {
      warnings.push(
        listing.sourcePath +
          ' • ' +
          field +
          ' • Public repository unavailable: ' +
          ref +
          '. Showing the authored link only.',
      )
      unavailable.add(repoKey)
    }
    const demo = input.demo ?? inherited?.demo
    return {
      entry: {
        title,
        href,
        description: input.description ?? target?.description ?? repository?.description ?? undefined,
        repository,
        demo: demo === href || demo === repository?.url ? undefined : demo,
      },
      repoKey,
    }
  }
  for (const doc of model.pages) {
    if (doc.tree) continue
    const fm = fields.get(doc.sourcePath)!
    if (doc.sectionIndex && model.sections.some(section => section.name === doc.section && section.kind === 'posts'))
      continue
    if (doc.section && !doc.sectionIndex) {
      doc.project = resolve({}, doc, 'repo', doc)?.entry
      continue
    }
    if (!doc.sectionIndex && !fm.projects) continue
    const entries: ProjectInput[] =
      fm.projects ??
      model.pages
        .filter(p => p.section === doc.section && !p.sectionIndex)
        .sort((a, b) => {
          const first = fields.get(a.sourcePath)?.order ?? Infinity
          const second = fields.get(b.sourcePath)?.order ?? Infinity
          if (first !== second) return first - second
          const left = a.sourcePath.normalize('NFC')
          const right = b.sourcePath.normalize('NFC')
          return left === right ? 0 : left < right ? -1 : 1
        })
        .map(p => ({page: '/' + p.sourcePath}))
    doc.projects = []
    const links = new Set<string>()
    const ids = new Set<string>()
    const repoRefs = new Set<string>()
    for (const [i, input] of entries.entries()) {
      const field = 'projects[' + i + ']'
      const resolved = resolve(input, doc, field)
      if (!resolved) continue
      const {entry: project, repoKey} = resolved
      const id = project.repository?.id
      const normalizedHref = normalizeHrefForDedup(project.href)
      if (links.has(normalizedHref) || (id && ids.has(id)) || (repoKey && repoRefs.has(repoKey))) {
        diagnostics.push({
          file: doc.sourcePath,
          field,
          code: 'DUPLICATE_PROJECT',
          message: 'Duplicate project destination or repository ' + project.href,
          ...fm.locate?.('projects'),
        })
        continue
      }
      if (id) ids.add(id)
      if (repoKey) repoRefs.add(repoKey)
      links.add(normalizedHref)
      doc.projects.push(project)
    }
  }
}
