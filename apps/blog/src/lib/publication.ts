import {decodePathSegmentStrict, encodePathSegment} from '@slug/contract'
import {documentRoute, exportSection} from './export-slug'
import fs from 'node:fs'
import path from 'node:path'
import type {PublicationModel} from '../build/types'
import {normalizeBasePath} from './href'

export {normalizeBasePath, siteHref} from './href'

let cachedKey = ''
let cachedMtimeMs = -1
let cachedModel: PublicationModel | null = null

function resolveModelPath(): string {
  const explicit = process.env.SLUG_BUILD_MODEL?.trim()
  if (explicit) return explicit
  return path.resolve(process.cwd(), '.slug-build', 'publication.json')
}

/**
 * Resolve the active runtime basePath matching `next.config.ts`:
 * - During static export (`build-site.ts`), `SLUG_BASE_PATH` equals `model.site.encodedBasePath`.
 * - During `vite dev`, `SLUG_BASE_PATH` defaults to `""` so rebasing links prevents 404s
 *   even if `.slug-build/publication.json` was previously compiled for a project prefix.
 */
function resolveRuntimeBasePath(modelBasePath: string): string {
  if (process.env.SLUG_BASE_PATH !== undefined) {
    return normalizeBasePath(process.env.SLUG_BASE_PATH)
  }
  if (process.env.NODE_ENV !== 'production') {
    return ''
  }
  return modelBasePath
}

function decodeBasePath(encodedBasePath: string): string {
  if (!encodedBasePath) return ''
  const segments = encodedBasePath
    .slice(1)
    .split('/')
    .map(seg => {
      const decoded = decodePathSegmentStrict(seg)
      return decoded.ok ? decoded.value : seg
    })
  return '/' + segments.join('/')
}

function rebaseModelForRuntime(model: PublicationModel, activeBasePath: string): PublicationModel {
  if (activeBasePath === model.site.encodedBasePath) {
    return model
  }
  const activeDecodedBasePath = decodeBasePath(activeBasePath)
  const rebaseDoc = <T extends {encodedPath: string; decodedPath: string}>(doc: T): T => ({
    ...doc,
    encodedPath: activeBasePath + doc.encodedPath.slice(model.site.encodedBasePath.length),
    decodedPath: activeDecodedBasePath + doc.decodedPath.slice(model.site.decodedBasePath.length),
  })
  return {
    ...model,
    site: {
      ...model.site,
      encodedBasePath: activeBasePath,
      decodedBasePath: activeDecodedBasePath,
    },
    articles: model.articles.map(rebaseDoc),
    pages: model.pages.map(rebaseDoc),
  }
}

export function getPublication(): PublicationModel {
  const filePath = resolveModelPath()
  const stat = fs.statSync(filePath)
  const runtimeEnvBase = process.env.SLUG_BASE_PATH ?? `__env_${process.env.NODE_ENV ?? 'dev'}`
  const exportFlag = process.env.SLUG_STATIC_EXPORT ?? ''
  const cacheKey = `${filePath}::${runtimeEnvBase}::${exportFlag}`

  if (cachedModel && cachedKey === cacheKey && cachedMtimeMs === stat.mtimeMs) {
    return cachedModel
  }

  const raw = fs.readFileSync(filePath, 'utf-8')
  const parsed = JSON.parse(raw) as PublicationModel
  const activeBasePath = resolveRuntimeBasePath(parsed.site.encodedBasePath)
  const rebased = rebaseModelForRuntime(parsed, activeBasePath)

  cachedKey = cacheKey
  cachedMtimeMs = stat.mtimeMs
  cachedModel = rebased
  return rebased
}

export function buildRoutes(model: PublicationModel, exporting = process.env.SLUG_STATIC_EXPORT === '1') {
  const folder = (name: string) => (exporting && name ? exportSection(name) : name)
  const indexes = new Map(model.pages.filter(page => page.sectionIndex).map(page => [page.section, page]))
  return [
    {route: [], home: true},
    ...model.sections.map(section => ({route: [folder(section.name)], section, index: indexes.get(section.name)})),
    ...[...model.articles, ...model.pages.filter(page => !page.sectionIndex)].map(article => ({
      route: documentRoute(article, exporting),
      article,
    })),
  ]
}

// Reuse the index for metadata and page rendering across the static export.
function indexRoutes(model: PublicationModel) {
  return new Map(buildRoutes(model).map(entry => [entry.route.join('/'), entry]))
}
const indexes = new WeakMap<PublicationModel, ReturnType<typeof indexRoutes>>()
export function contentRoutes() {
  const model = getPublication()
  let routes = indexes.get(model)
  if (!routes) {
    routes = indexRoutes(model)
    indexes.set(model, routes)
  }
  return routes
}

export function buildExportAliases(publication: PublicationModel): Record<string, string> | undefined {
  const aliases: Record<string, string> = {}
  const navPaths = new Set(publication.nav.map(item => item.path))
  for (const section of publication.sections) {
    const exported = exportSection(section.name)
    const canonical = '/' + encodePathSegment(section.name)
    if (exported !== section.name) {
      aliases['/' + exported] = canonical
    }
  }
  for (const doc of [...publication.articles, ...publication.pages.filter(p => !p.sectionIndex)]) {
    const canonical = doc.encodedPath.slice(publication.site.encodedBasePath.length).replace(/\/$/, '')
    if (!navPaths.has(canonical)) continue
    const exportedPath = '/' + documentRoute(doc, true).join('/')
    if (exportedPath !== canonical) {
      aliases[exportedPath] = canonical
    }
  }
  return Object.keys(aliases).length > 0 ? aliases : undefined
}
