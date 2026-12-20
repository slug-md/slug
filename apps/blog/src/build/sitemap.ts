import {ARTICLE_ROUTE_SEGMENT, encodePathSegment} from '@slug/contract'
import type {PublicationModel} from './types'
import {toXml} from 'xast-util-to-xml'
import type {ArticleSummary, SiteRecord} from './types'

type XastElement = {
  type: 'element'
  name: string
  attributes: Record<string, string>
  children: Array<XastElement | {type: 'text'; value: string}>
}

type XastRoot = {
  type: 'root'
  children: Array<{type: 'instruction'; name: string; value: string} | XastElement>
}

function el(
  name: string,
  attributes: Record<string, string>,
  children: Array<XastElement | {type: 'text'; value: string}> = [],
): XastElement {
  return {type: 'element', name, attributes, children}
}

function textEl(name: string, value: string): XastElement {
  return el(name, {}, [{type: 'text', value}])
}

export function generateSitemapXml(params: {
  pages?: PublicationModel['pages']
  sections?: PublicationModel['sections']
  site: SiteRecord
  articles: readonly ArticleSummary[]
  commitInstant: string
}): string {
  const {site, articles, commitInstant} = params

  let latestModified = commitInstant
  const latestBySection = new Map<string, string>()
  for (const article of articles) {
    if (Date.parse(article.modifiedAt) > Date.parse(latestModified)) {
      latestModified = article.modifiedAt
    }
    const prev = latestBySection.get(article.section)
    if (!prev || Date.parse(article.modifiedAt) > Date.parse(prev)) {
      latestBySection.set(article.section, article.modifiedAt)
    }
  }

  const entries: Array<{loc: string; lastmod?: string}> = [
    {loc: `${site.baseUrl}/`, lastmod: latestModified},
    {loc: `${site.baseUrl}/${ARTICLE_ROUTE_SEGMENT}/`, lastmod: latestBySection.get(ARTICLE_ROUTE_SEGMENT) ?? commitInstant},
  ]

  for (const article of articles) {
    entries.push({loc: article.canonicalUrl, lastmod: article.modifiedAt})
  }

  for (const page of params.pages ?? []) {
    if (!page.sectionIndex) entries.push({loc: page.canonicalUrl, lastmod: page.sitemapModifiedAt})
    else if (page.sitemapModifiedAt) latestBySection.set(page.section, page.sitemapModifiedAt)
  }
  for (const section of params.sections ?? []) {
    if (section.name !== ARTICLE_ROUTE_SEGMENT)
      entries.push({
        loc: site.baseUrl + '/' + encodePathSegment(section.name) + '/',
        lastmod: latestBySection.get(section.name) ?? (section.kind === 'posts' ? commitInstant : undefined),
      })
  }
  const urlNodes = entries.map(entry =>
    el('url', {}, [textEl('loc', entry.loc), ...(entry.lastmod ? [textEl('lastmod', entry.lastmod)] : [])]),
  )

  const tree: XastRoot = {
    type: 'root',
    children: [
      {
        type: 'instruction',
        name: 'xml',
        value: 'version="1.0" encoding="utf-8"',
      },
      el(
        'urlset',
        {
          xmlns: 'http://www.sitemaps.org/schemas/sitemap/0.9',
        },
        urlNodes,
      ),
    ],
  }

  return `${toXml(tree as Parameters<typeof toXml>[0])}\n`
}
