import {renderToString, generateHydrationScript} from '@solidjs/web'
import {createHash} from 'node:crypto'
import {encodePathSegment} from '@slug/contract'
import {buildRoutes} from '../src/lib/publication'
import {pageDirectory} from '../src/lib/pagination'
import {getMessages, resolveLocaleKey} from '../src/lib/i18n'
import {THEME_INIT_SCRIPT} from '../src/components/theme'
import type {PublicationModel} from '../src/build/types'
import {pages, type Route} from './paginate'
import {paginationLabels} from './pagination-labels'
import {App} from './App'
import {markdown, type Boot, type Content, type Page} from './data'

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
function data(boot: Boot) {
  const body = markdown(boot.initial.content)
  return JSON.stringify(boot, (_key, value) => (body && value === body ? {...body, html: ''} : value)).replaceAll(
    '<',
    '\\u003c',
  )
}
function metadata(model: PublicationModel, content: Content, route?: Route): Page {
  const {site} = model
  const name = site.title || site.profile.name || site.profile.login || 'Blog'
  const page = route && ('article' in route ? route.article : 'section' in route ? route.index : undefined)
  const section = route && 'section' in route ? route.section : undefined
  const paged = 'pagination' in content ? content.pagination : undefined
  const continuation = paged && paged.current > 1 ? paged : undefined
  const path = continuation
    ? continuation.directory + '/' + continuation.current
    : (page?.encodedPath ??
      site.encodedBasePath + (section ? '/' + encodePathSegment(section.name) + '/' : route ? '/' : '/404.html'))
  const canonical = continuation
    ? site.baseUrl + path.slice(site.encodedBasePath.length)
    : (page?.canonicalUrl ??
      (section ? site.baseUrl + '/' + encodePathSegment(section.name) + '/' : route ? site.baseUrl + '/' : undefined))
  const original = page?.title ?? section?.title ?? (route ? name : getMessages(site.lang).notFound.title)
  const label = continuation
    ? paginationLabels(resolveLocaleKey(site.lang)).page(continuation.current) + ' · ' + original
    : original
  const title = route && 'home' in route ? label : label + ' · ' + name
  const desc = page?.description ?? section?.title ?? (site.profile.bio || name)
  const head = ['<meta data-page name="description" content="' + escape(desc) + '">']
  if (content.kind === 'missing') head.push('<meta data-page name="robots" content="noindex">')
  if (canonical) {
    head.push('<link data-page rel="canonical" href="' + escape(canonical) + '">')
    for (const v of continuation ? [] : (page?.translations ?? []))
      head.push(
        '<link data-page rel="alternate" hreflang="' + escape(v.lang) + '" href="' + escape(v.canonicalUrl) + '">',
      )
    const dated = page && 'publishedAt' in page
    const properties: Record<string, string> = {
      'og:title': label,
      'og:description': desc,
      'og:type': dated ? 'article' : 'website',
      'og:url': canonical,
    }
    if (dated) {
      properties['article:published_time'] = page.publishedAt
      properties['article:modified_time'] = page.modifiedAt
    }
    for (const [key, value] of Object.entries(properties))
      head.push('<meta data-page property="' + key + '" content="' + escape(value) + '">')
    const names: Record<string, string> = {
      'twitter:card': 'summary',
      'twitter:title': label,
      'twitter:description': desc,
    }
    if (page?.tags.length) names.keywords = page.tags.join(',')
    if (page?.author) names.author = page.author
    for (const [key, value] of Object.entries(names))
      head.push('<meta data-page name="' + key + '" content="' + escape(value) + '">')
  }
  return {path, title, head: head.join(''), content}
}

export function renderSite(
  model: PublicationModel,
  files: {js: string; css: string},
  write: (file: string, body: string) => void,
) {
  const {site, nav, searchCacheTag} = model
  const base = site.encodedBasePath
  const version = createHash('sha256')
    .update(files.js)
    .update(files.css)
    .update(JSON.stringify(model))
    .digest('hex')
    .slice(0, 16)
  // Emit leaves before indexes and Home. Measure the actual UTF-8 bytes once,
  // including markup and metadata, without re-rendering or parsing Markdown.
  const sizes = new Map<string, number>()
  function output(content: Content, route?: Route) {
    const initial = metadata(model, content, route)
    const paged = 'pagination' in content ? content.pagination : undefined
    if (content.kind === 'posts' || content.kind === 'home') {
      const items = content.kind === 'posts' ? content.items.flat() : content.posts
      const paths = items.map(item => item.encodedPath)
      if (paged) paths.push(paged.directory + '/' + (paged.current + 1))
      if (content.kind === 'home') {
        const first = nav.find(item => item.count)
        if (first) paths.push(base + first.path)
      }
      for (const path of paths) {
        const bytes = sizes.get(path)
        if (!bytes) continue
        initial.prefetch ??= {}
        initial.prefetch[path] = bytes
      }
    }
    const boot: Boot = {site: {site, nav, searchCacheTag}, initial, version}
    const body = renderToString(() => <App {...boot} />)
    const filename =
      paged && paged.current > 1
        ? pageDirectory(route && 'section' in route ? route.section.name : undefined) + '/' + paged.current
        : (route?.file ?? '404')
    if (route) {
      const payload = JSON.stringify({version, page: initial})
      const bytes = Buffer.byteLength(payload)
      if (bytes <= 32 * 1024) sizes.set(initial.path.replace(/\/$/, ''), bytes)
      write(filename + '.txt', payload)
      // A directory has one URL with or without a trailing slash. Keep both
      // the directory's index payload and the short path used by the router.
      if (filename.endsWith('/index')) write(filename.slice(0, -6) + '.txt', payload)
    }
    const icon = site.profile.avatarUrl
      ? '<link rel="icon" href="' +
        escape(site.profile.avatarUrl) +
        '"><link rel="apple-touch-icon" href="' +
        escape(site.profile.avatarUrl) +
        '">'
      : ''
    write(
      filename + '.html',
      `<!doctype html><html lang="${escape(site.lang)}" data-color-mode="auto" data-dark-theme="dark" data-light-theme="light" data-visual-mode="auto-light" data-search-cache-tag="${escape(searchCacheTag ?? '')}"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><script>${THEME_INIT_SCRIPT}</script><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(initial.title)}</title>${initial.head}${icon}<link rel="alternate" title="${escape(site.title || site.profile.name || site.profile.login || 'Blog')}" href="${escape(base)}/feed.xml" type="application/atom+xml"><link rel="stylesheet" href="${escape(files.css)}">${generateHydrationScript()}<script type="module" src="${escape(files.js)}"></script></head><body><div id="app">${body}</div><script id="publication" type="application/json">${data(boot)}</script></body></html>`,
    )
  }
  for (const route of buildRoutes(model).reverse()) {
    for (const content of pages(model, route, version, write)) output(content, route)
  }
  output({kind: 'missing'})
}
