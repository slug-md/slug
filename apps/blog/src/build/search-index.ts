import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as pagefind from 'pagefind'
import {searchablePage} from '../lib/search'
import {escapeHtml} from './aliases'
import type {PublicationModel} from './types'

// Use the attribute form so commas, quotes and colons in authored values remain literal.
function field(kind: 'meta' | 'sort' | 'filter', key: string, value: string) {
  return `<meta data-pagefind-${kind}="${key}[content]" content="${escapeHtml(value)}">`
}

// Index the sanitized document HTML, including heading IDs, without the layout, comments or redirects.
export function* searchDocuments(model: PublicationModel) {
  const {articles, pages, site} = model
  const byName = new Intl.Collator(site.lang, {numeric: true, sensitivity: 'base'})
  const names = articles.toSorted((a, b) => byName.compare(a.title, b.title))
  const titleOrder = new Map(names.map((doc, n) => [doc, n]))
  const siteHeadings = new Set(model.sections.filter(section => section.titleKey).map(section => section.name))
  const documents = [...articles, ...pages.filter(searchablePage)]
  documents.sort((a, b) => (a.encodedPath < b.encodedPath ? -1 : a.encodedPath > b.encodedPath ? 1 : 0))
  for (const doc of documents) {
    const url = doc.encodedPath.slice(site.encodedBasePath.length)
    const fields = [field('meta', 'title', doc.title)]
    if (doc.section) fields.push(field('filter', 'section', doc.section))
    if (doc.searchKeywords) fields.push(field('meta', 'words', doc.searchKeywords))
    if ('publishedAt' in doc) {
      fields.push(
        field('meta', 'summary', doc.description),
        field('meta', 'author', doc.author ?? ''),
        field('meta', 'tags', doc.tags.join(' ')),
        field('meta', 'slug', doc.stem),
        ...doc.tags.map(tag => field('filter', 'tag', tag)),
        field('filter', 'year', doc.publishedLocalDate.slice(0, 4)),
        field('sort', 'published', doc.publishedAt),
        field('sort', 'updated', doc.modifiedAt),
        field('sort', 'name', String(titleOrder.get(doc))),
      )
    } else {
      fields.push(field('meta', 'path', decodeURIComponent(url).replaceAll('/', ' ')))
      const folder = url.match(/^\/[^/]+\/[^/]+\//)?.[0]
      if (folder) fields.push(field('filter', 'folder', folder))
    }
    // Local project write-ups have their own hits. Index external entries on the
    // listing where their text is visible, so search only ever links to this site.
    const projects = 'projects' in doc ? doc.projects?.filter(item => !item.href.startsWith('/')) : undefined
    const entries = projects?.map(({title, description, repository}) => {
      const text = [title, description, repository?.primaryLanguage?.name, ...(repository?.topics ?? [])]
      return '<p>' + escapeHtml(text.filter(Boolean).join(' ')) + '</p>'
    }).join('') ?? ''
    // ListingFrame renders generated section headings outside the Markdown.
    // Include the visible heading even when the listing only links to local pages.
    const heading = 'sectionIndex' in doc && doc.sectionIndex && siteHeadings.has(doc.section)
      ? '<h1>' + escapeHtml(doc.title) + '</h1>'
      : ''
    yield {url, content: `<html><head>${fields.join('')}</head><body>${heading}${doc.html}${entries}</body></html>`}
  }
}

function check(errors: string[]) {
  if (errors.length) throw new Error('Pagefind: ' + errors.join('\n'))
}

// Pagefind's entry includes the metadata hash for each language and the index version.
export function searchCacheTag(entry: Uint8Array) {
  return createHash('sha256').update(entry).digest('hex').slice(0, 16)
}

// Pagefind 1.6 can resolve a search with partial results after a failed chunk
// fetch. Observe the status inside its two scripts, including its non-worker
// fallback, without changing window.fetch or depending on minified internals.
function reportMissingChunks(file: pagefind.IndexFile): pagefind.IndexFile {
  if (file.path !== 'pagefind.js' && file.path !== 'pagefind-worker.js') return file
  const signal =
    file.path === 'pagefind-worker.js'
      ? `function slugMissingChunk() { self.postMessage('slug:missing-chunk') }`
      : `export let missingChunk = false
function slugMissingChunk() { missingChunk = true }
const Worker = globalThis.Worker && class extends globalThis.Worker {
  constructor(...args) {
    super(...args)
    this.addEventListener('message', event => {
      if (event.data === 'slug:missing-chunk') {
        event.stopImmediatePropagation()
        slugMissingChunk()
      }
    })
  }
}`
  const prelude =
    signal +
    String.raw`
const fetch = async (...args) => {
  const response = await globalThis.fetch(...args)
  if (response.status === 404 && /\.pf_(index|filter|meta|fragment)$/.test(response.url)) slugMissingChunk()
  return response
}
`
  return {...file, content: Buffer.concat([Buffer.from(prelude), file.content])}
}

export async function buildSearchIndex(model: PublicationModel) {
  if (!model.articles.length && !model.pages.some(searchablePage)) return {files: [], cacheTag: undefined}
  // One index per publication, including articles written in a different language from the site.
  const {index, errors} = await pagefind.createIndex({forceLanguage: model.site.lang, excludeSelectors: ['svg']})
  check(errors)
  if (!index) throw new Error('Pagefind could not create a search index')
  try {
    for (const document of searchDocuments(model)) {
      check((await index.addHTMLFile(document)).errors)
    }
    const bundle = await index.getFiles()
    check(bundle.errors)
    // Slug supplies its own Primer controls. Omit the optional Pagefind UIs.
    const files = bundle.files.filter(file => !/^pagefind-(?:.*ui|highlight)\./.test(file.path))
    const entry = files.find(file => file.path === 'pagefind-entry.json')
    if (!entry) throw new Error('Pagefind did not generate pagefind-entry.json')
    return {files: files.map(reportMissingChunks), cacheTag: searchCacheTag(entry.content)}
  } finally {
    await index.deleteIndex()
  }
}

export function writeSearchFiles(files: pagefind.IndexFile[], destination: string) {
  for (const file of files) {
    const target = path.join(destination, '__slug_search', file.path)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, file.content)
  }
}
