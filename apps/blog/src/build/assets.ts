import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { COMMUNITY_IMAGE_MAX_BYTES, encodePathSegment, isCommunityImagePath, type CommunityImage } from '@slug/contract'
import { imageSize } from 'image-size'
import type { Element, Root } from 'hast'
import { visit } from 'unist-util-visit'
import type { VFile } from 'vfile'
import { recordVFileDiagnostic } from './vfile'

export const BUNDLE_ASSETS_PREFIX = '__slug_assets'

export function publicationAssetOutputPath(sourceRelPosix: string): string {
  const normalized = sourceRelPosix.replace(/^\/+/, '')
  return normalized.startsWith('assets/') ? normalized : `${BUNDLE_ASSETS_PREFIX}/${normalized}`
}

// Hash the actual staged bytes once per distinct reference in each assembly or
// verification pass. This includes both global assets and co-located bundle files.
export function publicationImages(outputDir: string, baseUrl: string) {
  const cache = new Map<string, CommunityImage>()
  const root = fs.realpathSync(outputDir)
  let buffer: Buffer | undefined
  return (asset: string): CommunityImage | undefined => {
    if (!isCommunityImagePath(asset)) return
    const previous = cache.get(asset)
    if (previous) return previous
    const segments = publicationAssetOutputPath(asset).split('/')
    const target = path.join(root, ...segments)
    if (!fs.existsSync(target)) return // The artifact verifier reports missing copies.
    const real = fs.realpathSync(target)
    if (!isWithinDirectory(root, real)) throw new Error('Invalid staged image path: ' + asset)
    const stat = fs.statSync(real)
    if (!stat.isFile()) throw new Error('Invalid staged image: ' + asset)
    if (stat.size > COMMUNITY_IMAGE_MAX_BYTES) return // Keep the original link for large media.
    const digest = createHash('sha256')
    buffer ??= Buffer.allocUnsafe(128 * 1024)
    const file = fs.openSync(real, 'r')
    try {
      let count: number
      while ((count = fs.readSync(file, buffer))) digest.update(buffer.subarray(0, count))
    } finally {
      fs.closeSync(file)
    }
    const image = {url: baseUrl + '/' + segments.map(encodePathSegment).join('/'), hash: digest.digest('hex')}
    cache.set(asset, image)
    return image
  }
}

export interface ResolveLocalAssetsOptions {
  articleRoutes?: ReadonlyMap<string, string>
  pagePaths?: ReadonlySet<string>
  contentDirReal: string
  encodedBasePath: string
  runtimeBasePath?: string
  bundleDirReal?: string
}

export interface ResolveGitHubAssetsOptions {
  owner: string
  repo: string
  branch: string
}

const EXTERNAL_OR_SPECIAL_SCHEME_RE = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|#)/

function isWithinDirectory(dirRealPath: string, candidateRealPath: string): boolean {
  return candidateRealPath === dirRealPath || candidateRealPath.startsWith(`${dirRealPath}${path.sep}`)
}

function isAllowedBundleAsset(bundleDirReal: string, candidatePath: string): boolean {
  if (!isWithinDirectory(bundleDirReal, candidatePath) || candidatePath === bundleDirReal) {
    return false
  }
  const rel = path.relative(bundleDirReal, candidatePath)
  const segments = rel.split(path.sep).filter(Boolean)
  if (segments.length === 0 || segments.some(seg => seg.startsWith('.'))) {
    return false
  }
  if (/\.md$/i.test(segments[segments.length - 1]!)) {
    return false
  }
  return true
}

function isAllowedLocalAssetPath(candidatePath: string, assetsRoot: string, bundleDirReal?: string): boolean {
  if (isWithinDirectory(assetsRoot, candidatePath)) return true
  if (bundleDirReal && isAllowedBundleAsset(bundleDirReal, candidatePath)) return true
  return false
}

function splitUrlSuffix(rawUrl: string): { pathPart: string; suffix: string } {
  const qIndex = rawUrl.indexOf('?')
  const hIndex = rawUrl.indexOf('#')
  let cut = -1
  if (qIndex !== -1 && hIndex !== -1) {
    cut = Math.min(qIndex, hIndex)
  } else if (qIndex !== -1) {
    cut = qIndex
  } else if (hIndex !== -1) {
    cut = hIndex
  }
  if (cut === -1) {
    return { pathPart: rawUrl, suffix: '' }
  }
  return { pathPart: rawUrl.slice(0, cut), suffix: rawUrl.slice(cut) }
}

function resolveLocalAssetUrl(
  rawUrl: string,
  node: Element,
  file: VFile,
  options: ResolveLocalAssetsOptions,
  referencedAssets: Set<string>,
): { publicUrl: string; realPath: string; relativePosix: string } | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || EXTERNAL_OR_SPECIAL_SCHEME_RE.test(trimmed)) {
    return null
  }

  const { pathPart, suffix } = splitUrlSuffix(trimmed)
  if (!pathPart) return null

  let decodedPathPart: string
  try {
    decodedPathPart = decodeURIComponent(pathPart)
  } catch {
    if (node.tagName !== 'a' || /(?:^|\/)assets(?:\/|$)/i.test(pathPart)) {
      recordVFileDiagnostic(file, {
        code: 'INVALID_ASSET_URL',
        field: 'asset',
        message: `Malformed percent-encoding in local asset URL "${rawUrl}"`,
        place: node.position,
      })
    }
    return null
  }

  const sourcePath = file.path || ''
  const assetsRoot = path.join(options.contentDirReal, 'assets')
  const sourceAbsDir = path.dirname(path.join(options.contentDirReal, sourcePath))
  const resolvedCandidate = decodedPathPart.startsWith('/')
    ? path.resolve(options.contentDirReal, decodedPathPart.replace(/^\/+/, ''))
    : path.resolve(sourceAbsDir, decodedPathPart)

  // First check lexical confinement inside contentDir/assets/ (or the document's own bundle directory)
  if (!isAllowedLocalAssetPath(resolvedCandidate, assetsRoot, options.bundleDirReal)) {
    // Anchors may refer to published routes. Local image URLs must be assets.
    if (node.tagName !== 'a') {
      recordVFileDiagnostic(file, {
        code: 'ASSET_ESCAPE',
        field: 'asset',
        message: options.bundleDirReal
          ? `Local image "${rawUrl}" must reside within this bundle directory or the repository assets/ directory`
          : `Local image "${rawUrl}" must reside within the repository assets/ directory`,
        place: node.position,
      })
    }
    return null
  }

  if (!fs.existsSync(resolvedCandidate)) {
    recordVFileDiagnostic(file, {
      code: 'MISSING_ASSET',
      field: 'asset',
      message: `Referenced local asset not found: "${rawUrl}"`,
      place: node.position,
    })
    return null
  }

  let realAssetPath: string
  try {
    realAssetPath = fs.realpathSync(resolvedCandidate)
  } catch {
    recordVFileDiagnostic(file, {
      code: 'MISSING_ASSET',
      field: 'asset',
      message: `Referenced local asset symlink cannot be resolved: "${rawUrl}"`,
      place: node.position,
    })
    return null
  }

  if (!isAllowedLocalAssetPath(realAssetPath, assetsRoot, options.bundleDirReal)) {
    recordVFileDiagnostic(file, {
      code: 'ASSET_ESCAPE',
      field: 'asset',
      message: options.bundleDirReal
        ? `Local asset "${rawUrl}" resolves outside the bundle or published assets/ directory`
        : `Local asset "${rawUrl}" resolves outside the published assets/ directory`,
      place: node.position,
    })
    return null
  }

  if (!fs.statSync(realAssetPath).isFile()) {
    recordVFileDiagnostic(file, {
      code: 'INVALID_ASSET',
      field: 'asset',
      message: `Referenced local asset is not a regular file: "${rawUrl}"`,
      place: node.position,
    })
    return null
  }

  const relativeFromContent = path.relative(options.contentDirReal, realAssetPath)
  const posixSegments = relativeFromContent.split(path.sep).filter(Boolean)
  const relativePosix = posixSegments.join('/')
  const outputRelPosix = publicationAssetOutputPath(relativePosix)
  const encodedPublicPath = `/${outputRelPosix.split('/').map(encodePathSegment).join('/')}`
  const publicUrl = `${options.encodedBasePath}${encodedPublicPath}${suffix}`

  referencedAssets.add(relativePosix)
  return { publicUrl, realPath: realAssetPath, relativePosix }
}

// Srcset URLs can contain commas (including data URLs). Read the entire URL
// token before looking for a trailing comma or a descriptor separator.
function rewriteSrcSetProperty(value: unknown, resolve: (url: string) => string | null): string | null {
  const input = Array.isArray(value) ? value.join(', ') : value
  if (typeof input !== 'string') return null
  const candidates: string[] = []
  let cursor = 0
  while (cursor < input.length) {
    while (cursor < input.length && /[,\t\n\f\r ]/.test(input[cursor]!)) cursor++
    const start = cursor
    while (cursor < input.length && !/[\t\n\f\r ]/.test(input[cursor]!)) cursor++
    const token = input.slice(start, cursor)
    if (!token) break
    const url = token.replace(/,+$/, '')
    const rewritten = resolve(url) ?? url
    if (url !== token) {
      candidates.push(rewritten)
      continue
    }
    const comma = input.indexOf(',', cursor)
    const end = comma === -1 ? input.length : comma
    candidates.push(rewritten + input.slice(cursor, end).trimEnd())
    cursor = end + 1
  }
  return candidates.join(', ')
}

/**
 * Rehype plugin that resolves relative local assets against `file.path`, confines them to
 * `<contentDir>/assets/`, records diagnostics with node positions on `VFile`, tracks
 * referenced assets in `file.data.assets`, reads image dimensions WITHOUT modifying author
 * `alt` text, and rewrites URLs with `encodedBasePath`.
 */
export function rehypeResolveLocalAssets(options: ResolveLocalAssetsOptions) {
  // Only single URLs are rebased in rehypePublicationLinks. Emit srcset at the runtime base here.
  const srcSetOptions = {...options, encodedBasePath: options.runtimeBasePath ?? options.encodedBasePath}
  return (tree: Root, file: VFile) => {
    const referencedAssets = new Set<string>(file.data.assets ?? [])
    const unresolvedMarkdownLinks = new Set<string>(file.data.unresolvedMarkdownLinks ?? [])

    visit(tree, 'element', (node: Element) => {
      if (!node.properties) return

      if (node.tagName === 'img' || node.tagName === 'source') {
        if (node.properties.srcSet !== undefined) {
          const rewritten = rewriteSrcSetProperty(node.properties.srcSet, url =>
            resolveLocalAssetUrl(url, node, file, srcSetOptions, referencedAssets)?.publicUrl ?? null,
          )
          if (rewritten !== null) node.properties.srcSet = rewritten
        }
        const src = node.properties.src
        if (typeof src !== 'string' || !src.trim()) return
        const resolved = resolveLocalAssetUrl(src, node, file, options, referencedAssets)
        if (!resolved) return

        node.properties.src = resolved.publicUrl

        if (node.tagName === 'img') {
          if (node.properties.loading === undefined) {
            node.properties.loading = 'lazy'
          }
          if (node.properties.decoding === undefined) {
            node.properties.decoding = 'async'
          }

          if (node.properties.width === undefined && node.properties.height === undefined) {
            try {
              const bytes = fs.readFileSync(resolved.realPath)
              const dims = imageSize(bytes)
              if (dims.width && dims.height) {
                node.properties.width = dims.width
                node.properties.height = dims.height
              }
            } catch {
              // Ignore image formats whose dimensions cannot be inferred (e.g. some SVGs)
            }
          }
          // Preserve author alt text verbatim — never overwrite node.properties.alt!
        }
      } else if (node.tagName === 'a') {
        const href = node.properties.href
        if (typeof href !== 'string' || !href.trim()) return
        const trimmedHref = href.trim()
        if (options.articleRoutes && !EXTERNAL_OR_SPECIAL_SCHEME_RE.test(trimmedHref)) {
          const {pathPart, suffix} = splitUrlSuffix(trimmedHref)
          if (!pathPart) return
          let decodedPath = pathPart
          try {
            decodedPath = decodeURIComponent(pathPart)
            const source = path.posix.resolve('/', path.posix.dirname(file.path), decodedPath).slice(1)
            const route = options.articleRoutes.get(source.normalize('NFC'))
            if (route) {
              node.properties.href = route + suffix
              return
            }
            // A clean tree URL can share the document's asset directory.
            // Resolve published pages before checking for a physical attachment.
            if (options.pagePaths && options.bundleDirReal) {
              const encoded = '/' + source.normalize('NFC').split('/').map(encodePathSegment).join('/')
              const target = options.encodedBasePath + encoded
              if (options.pagePaths.has(target)) {
                node.properties.href = target + (pathPart.endsWith('/') ? '/' : '') + suffix
                return
              }
            }
          } catch {
            // The asset resolver below reports malformed escapes with source positions.
          }
          if (/\.md$/i.test(decodedPath)) {
            unresolvedMarkdownLinks.add(trimmedHref)
          }
        }
        const resolved = resolveLocalAssetUrl(trimmedHref, node, file, options, referencedAssets)
        if (resolved) {
          node.properties.href = resolved.publicUrl
        }
      }
    })

    file.data.assets = Array.from(referencedAssets).sort()
    file.data.unresolvedMarkdownLinks = Array.from(unresolvedMarkdownLinks).sort()
  }
}

function resolveGitHubRelativeUrl(
  rawUrl: string,
  options: ResolveGitHubAssetsOptions,
  kind: 'raw' | 'blob',
): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || EXTERNAL_OR_SPECIAL_SCHEME_RE.test(trimmed)) {
    return null
  }

  const { pathPart, suffix } = splitUrlSuffix(trimmed)
  if (!pathPart) return null

  let decodedPathPart: string
  try {
    decodedPathPart = decodeURIComponent(pathPart)
  } catch {
    decodedPathPart = pathPart
  }

  const rawSegments = decodedPathPart.replace(/^\/+/, '').split('/')
  const normalizedSegments: string[] = []
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (normalizedSegments.length === 0) {
        return null
      }
      normalizedSegments.pop()
      continue
    }
    normalizedSegments.push(seg)
  }

  const encodedOwner = encodeURIComponent(options.owner)
  const encodedRepo = encodeURIComponent(options.repo)
  const encodedBranch = (options.branch || 'HEAD')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')

  if (normalizedSegments.length === 0) {
    if (kind === 'blob') {
      return `https://github.com/${encodedOwner}/${encodedRepo}${suffix}`
    }
    return null
  }

  const encodedPath = normalizedSegments.map(encodePathSegment).join('/')
  if (kind === 'raw') {
    return `https://raw.githubusercontent.com/${encodedOwner}/${encodedRepo}/${encodedBranch}/${encodedPath}${suffix}`
  }
  return `https://github.com/${encodedOwner}/${encodedRepo}/blob/${encodedBranch}/${encodedPath}${suffix}`
}

/**
 * Rehype plugin that rewrites relative media/link URLs inside a remote GitHub repository
 * Markdown document (such as a user's profile README) to `raw.githubusercontent.com` and
 * `github.com/.../blob/...` URLs against that repository's default branch.
 */
export function rehypeResolveGitHubAssets(options: ResolveGitHubAssetsOptions) {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (!node.properties) return

      if (node.tagName === 'img' || node.tagName === 'source') {
        const src = node.properties.src
        if (typeof src === 'string' && src.trim()) {
          const resolved = resolveGitHubRelativeUrl(src, options, 'raw')
          if (resolved) {
            node.properties.src = resolved
          }
        }

        if (node.properties.srcSet !== undefined) {
          const rewrittenSrcSet = rewriteSrcSetProperty(node.properties.srcSet, url =>
            resolveGitHubRelativeUrl(url, options, 'raw'),
          )
          if (rewrittenSrcSet !== null) {
            node.properties.srcSet = rewrittenSrcSet
          }
        }

        if (node.tagName === 'img' && node.properties.decoding === undefined) {
          node.properties.decoding = 'async'
        }
      } else if (node.tagName === 'a') {
        const href = node.properties.href
        if (typeof href === 'string' && href.trim()) {
          const resolved = resolveGitHubRelativeUrl(href, options, 'blob')
          if (resolved) {
            node.properties.href = resolved
          }
        }
      }
    })
  }
}
