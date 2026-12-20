import type {PageRecord} from '../build/types'
import {createHash} from 'node:crypto'

// Vinext can collapse percent escapes while prerendering dynamic segments.
// Use an unambiguous build-only segment for those articles. Pages assembly
// publishes the HTML and RSC payload under the article's canonical filename.
export function exportSlug(article: {stem: string; decodedPath: string}): string {
  return /^[A-Za-z0-9_-]+$/.test(article.stem) && !article.stem.startsWith('__slug_')
    ? article.stem
    : '__slug_article_' + createHash('sha256').update(article.decodedPath).digest('hex')
}

export function exportSection(name: string) {
  return exportSlug({stem: name, decodedPath: '/' + name})
}

// Folder indexes use the folder's route in Vinext and its index files on Pages.
export function documentRoute(doc: PageRecord, exporting: boolean): string[] {
  const directory = doc.tree?.directory ?? doc.section
  const route = directory ? directory.split('/') : []
  const folders = exporting ? route.map(exportSection) : route
  if (doc.stem !== 'index') folders.push(exporting ? exportSlug(doc) : doc.stem)
  return folders
}
