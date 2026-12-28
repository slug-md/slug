import {
  ARTICLE_ROUTE_SEGMENT,
  COMMENTS_MANIFEST,
  COMMUNITY_MANIFEST,
  encodePathSegment,
  validateDecodedSegment,
} from '@slug/contract'

export interface ResolvedAliasTarget {
  /** Normalized decoded site-relative alias path starting with "/", e.g. "/2024/05/old-post" or "/old/" */
  decodedAliasPath: string
  /** Normalized encoded site-relative alias path starting with "/", e.g. "/2024/05/old-post" */
  encodedAliasPath: string
  /** Relative POSIX output file path inside the Pages staging directory, e.g. "2024/05/old-post.html" or "old/index.html" */
  outputRelPath: string
}

const DEFAULT_SECTION_NAMES: ReadonlySet<string> = new Set([ARTICLE_ROUTE_SEGMENT])

const RESERVED_EXACT_OUTPUT_PATHS = new Set([
  ...['index', 'index/index', '404', '404/index', 'cname', 'cname/index', ARTICLE_ROUTE_SEGMENT, ARTICLE_ROUTE_SEGMENT + '/index'].flatMap(name => [
    name + '.html',
    name + '.txt',
  ]),
  'feed.xml',
  'sitemap.xml',
  '.nojekyll',
  COMMENTS_MANIFEST.toLowerCase(),
])

const RESERVED_TOP_SEGMENTS = new Set(['_next', 'assets', '__slug_search', '__slug_assets', COMMUNITY_MANIFEST])

export function resolveAliasTarget(
  rawAlias: string,
  sectionNames: ReadonlySet<string> = DEFAULT_SECTION_NAMES,
): { ok: true; value: ResolvedAliasTarget } | { ok: false; message: string } {
  const trimmed = rawAlias.trim()
  if (!trimmed.startsWith('/')) {
    return { ok: false, message: `Alias "${rawAlias}" must start with "/"` }
  }
  if (trimmed === '/') {
    return { ok: false, message: 'Alias cannot target the site root "/"' }
  }
  if (trimmed.includes('?') || trimmed.includes('#') || trimmed.includes('\\')) {
    return { ok: false, message: `Alias "${rawAlias}" must not contain query strings, fragments, or backslashes` }
  }
  if (trimmed.includes('//')) {
    return { ok: false, message: `Alias "${rawAlias}" must not contain empty "//" path segments` }
  }

  const trailingSlash = trimmed.endsWith('/')
  const body = trailingSlash ? trimmed.slice(1, -1) : trimmed.slice(1)
  if (!body) {
    return { ok: false, message: `Alias "${rawAlias}" must not be empty` }
  }

  const rawSegments = body.split('/')
  const decodedSegments: string[] = []
  for (const seg of rawSegments) {
    const validated = validateDecodedSegment(seg)
    if (!validated.ok) {
      return { ok: false, message: `Invalid alias segment in "${rawAlias}": ${validated.error.message}` }
    }
    if (validated.value.startsWith('.')) {
      return { ok: false, message: `Alias "${rawAlias}" must not contain hidden dot-segments` }
    }
    decodedSegments.push(validated.value)
  }

  const firstLower = decodedSegments[0]!.toLowerCase()
  if (RESERVED_TOP_SEGMENTS.has(firstLower)) {
    return { ok: false, message: `Alias "${rawAlias}" cannot target reserved "/${firstLower}/" directory` }
  }

  const encodedSegments = decodedSegments.map(encodePathSegment)
  const decodedAliasPath = `/${decodedSegments.join('/')}${trailingSlash ? '/' : ''}`
  const encodedAliasPath = `/${encodedSegments.join('/')}${trailingSlash ? '/' : ''}`

  let outputRelPath: string
  if (trailingSlash) {
    outputRelPath = `${decodedSegments.join('/')}/index.html`
  } else {
    const last = decodedSegments[decodedSegments.length - 1]!
    const isSectionLeaf = decodedSegments.length === 2 && sectionNames.has(firstLower)
    if (/\.html$/i.test(last)) {
      outputRelPath = `${decodedSegments.slice(0, -1).concat(last.slice(0, -5) + '.html').join('/')}`
    } else if (/\.txt$/i.test(last) || (/\.[a-z0-9]+$/i.test(last) && !isSectionLeaf)) {
      return {
        ok: false,
        message: `Alias "${rawAlias}" must be a clean route path, trailing-slash path, or .html path`,
      }
    } else {
      outputRelPath = `${decodedSegments.join('/')}.html`
    }
  }

  if (RESERVED_EXACT_OUTPUT_PATHS.has(outputRelPath.toLowerCase())) {
    return { ok: false, message: `Alias "${rawAlias}" collides with reserved site route "${outputRelPath}"` }
  }

  return {
    ok: true,
    value: {
      decodedAliasPath,
      encodedAliasPath,
      outputRelPath,
    },
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderAliasRedirectHtml(params: {
  canonicalUrl: string
  targetHref: string
  title: string
  lang: string
}): string {
  const canonical = escapeHtml(params.canonicalUrl)
  const target = escapeHtml(params.targetHref)
  const title = escapeHtml(params.title)
  const lang = escapeHtml(params.lang)
  const jsTarget = JSON.stringify(params.targetHref).replace(/</g, '\\u003c')
  return [
    '<!DOCTYPE html>',
    `<html lang="${lang}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<title>Redirecting to ${title}</title>`,
    `<link rel="canonical" href="${canonical}">`,
    '<meta name="robots" content="noindex">',
    `<meta http-equiv="refresh" content="0; url=${target}">`,
    `<script>window.location.replace(${jsTarget} + window.location.search + window.location.hash);</script>`,
    '</head>',
    '<body>',
    `<p>Redirecting to <a href="${target}">${title}</a>…</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
