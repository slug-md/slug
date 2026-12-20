import {decodePathSegmentStrict, encodePathSegment} from '@slug/contract'

export function normalizeBasePath(raw: string | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '')
  return trimmed ? `/${trimmed}` : ''
}

export function siteHref(encodedBasePath: string, subpath: string): string {
  if (!encodedBasePath) return subpath
  if (subpath === '/') return `${encodedBasePath}/`
  return `${encodedBasePath}${subpath}`
}

export function articleRoute(stem: string, section: string): string {
  return `/${encodePathSegment(section)}/${encodePathSegment(stem)}`
}

// Vinext supplies encoded catch-all params. Decode each segment once before
// joining so literal percent escapes stay distinct and cannot create a slash.
export function contentRouteKey(route: readonly string[]): string | undefined {
  const segments: string[] = []
  for (const raw of route) {
    const segment = decodePathSegmentStrict(raw)
    if (!segment.ok) return undefined
    segments.push(segment.value)
  }
  return segments.join('/')
}

export function normalizeNavRoute(
  pathname: string,
  encodedBasePath: string,
  exportAliases?: Record<string, string>,
): string {
  let stripped = pathname
  if (encodedBasePath) {
    if (pathname === encodedBasePath) stripped = '/'
    else if (pathname.startsWith(encodedBasePath + '/')) stripped = pathname.slice(encodedBasePath.length)
  }
  const trimmed = stripped.replace(/\/$/, '') || '/'
  if (exportAliases) {
    const exact = exportAliases[trimmed]
    if (exact) return exact
    // Nested tabs can themselves have build-only segments. Match the deepest ancestor.
    for (let slash = trimmed.lastIndexOf('/'); slash > 0; slash = trimmed.lastIndexOf('/', slash - 1)) {
      const prefix = exportAliases[trimmed.slice(0, slash)]
      if (prefix) {
        stripped = prefix + trimmed.slice(slash)
        break
      }
    }
  }
  const candidate = stripped.replace(/\/$/, '') || '/'
  if (candidate === '/') return '/'
  const segments = candidate.slice(1).split('/')
  const canonical: string[] = []
  for (const seg of segments) {
    const decoded = decodePathSegmentStrict(seg)
    if (!decoded.ok) return candidate
    canonical.push(encodePathSegment(decoded.value))
  }
  return '/' + canonical.join('/')
}
