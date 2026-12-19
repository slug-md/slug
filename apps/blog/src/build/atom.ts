import { toXml } from 'xast-util-to-xml'
import type { ArticleSummary, SiteRecord } from './types'

type XastElement = {
  type: 'element'
  name: string
  attributes: Record<string, string>
  children: Array<XastElement | { type: 'text'; value: string }>
}

type XastRoot = {
  type: 'root'
  children: Array<{ type: 'instruction'; name: string; value: string } | XastElement>
}

function el(
  name: string,
  attributes: Record<string, string>,
  children: Array<XastElement | { type: 'text'; value: string }> = [],
): XastElement {
  return {
    type: 'element',
    name,
    attributes,
    children,
  }
}

function textEl(name: string, value: string, attributes: Record<string, string> = {}): XastElement {
  return el(name, attributes, [{ type: 'text', value }])
}

/**
 * Generate deterministic RFC 4287 Atom 1.0 XML using xast + xast-util-to-xml.
 * Uses only build-model timestamps (latest entry modification or content commit instant)
 * so repeated builds produce byte-identical feeds regardless of wall clock or runner TZ.
 */
export function generateAtomFeed(params: {
  site: SiteRecord
  articles: readonly (ArticleSummary & { html?: string })[]
  commitInstant: string
}): string {
  const { site, articles, commitInstant } = params
  const siteRootUrl = `${site.baseUrl}/`
  const feedSelfUrl = `${site.baseUrl}/feed.xml`
  const authorName = site.profile.name?.trim() || site.profile.login || site.title?.trim() || 'Blog'
  const feedTitle = site.title?.trim() || `${authorName}'s Blog`
  const feedLang = site.lang?.trim() || 'en'

  // Latest modified instant across admitted articles, or content commit instant for empty feed
  let feedUpdated = commitInstant
  if (articles.length > 0) {
    let maxMs = -Infinity
    let maxIso = articles[0]!.modifiedAt
    for (const article of articles) {
      const ms = Date.parse(article.modifiedAt)
      if (ms > maxMs) {
        maxMs = ms
        maxIso = article.modifiedAt
      }
    }
    feedUpdated = maxIso
  }

  const authorChildren: XastElement[] = [textEl('name', authorName)]
  if (site.profile.url) {
    authorChildren.push(textEl('uri', site.profile.url))
  }
  if (site.profile.email) {
    authorChildren.push(textEl('email', site.profile.email))
  }

  const feedChildren: XastElement[] = [
    textEl('id', siteRootUrl),
    textEl('title', feedTitle),
    textEl('updated', feedUpdated),
    el('link', { rel: 'self', href: feedSelfUrl, type: 'application/atom+xml' }),
    el('link', { rel: 'alternate', href: siteRootUrl, type: 'text/html' }),
    el('author', {}, authorChildren),
  ]

  if (site.profile.bio) {
    feedChildren.push(textEl('subtitle', site.profile.bio))
  }

  for (const article of articles) {
    const entryChildren: XastElement[] = [
      textEl('id', article.canonicalUrl),
      textEl('title', article.title),
      el('link', { rel: 'alternate', href: article.canonicalUrl, type: 'text/html' }),
      textEl('published', article.publishedAt),
      textEl('updated', article.modifiedAt),
      textEl('summary', article.description, { type: 'text' }),
    ]

    if (typeof article.html === 'string' && article.html.length > 0) {
      entryChildren.push(textEl('content', article.html, { type: 'html' }))
    }

    if (article.author) {
      entryChildren.push(el('author', {}, [textEl('name', article.author)]))
    }

    for (const tag of article.tags) {
      entryChildren.push(el('category', { term: tag }))
    }

    const entryAttrs: Record<string, string> = {}
    if (typeof article.html === 'string' && article.html.length > 0) {
      entryAttrs['xml:base'] = article.canonicalUrl
    }
    if (article.lang && article.lang !== feedLang) {
      entryAttrs['xml:lang'] = article.lang
    }

    feedChildren.push(el('entry', entryAttrs, entryChildren))
  }

  const tree: XastRoot = {
    type: 'root',
    children: [
      {
        type: 'instruction',
        name: 'xml',
        value: 'version="1.0" encoding="utf-8"',
      },
      el(
        'feed',
        {
          xmlns: 'http://www.w3.org/2005/Atom',
          'xml:lang': feedLang,
        },
        feedChildren,
      ),
    ],
  }

  return `${toXml(tree as Parameters<typeof toXml>[0])}\n`
}
