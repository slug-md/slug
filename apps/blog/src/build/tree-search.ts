import {encodePathSegment} from '@slug/contract'
import type {PublicationModel} from './types'
import type {SearchEntry} from '../lib/search'

export function treeSearchUrl(base: string, section: string) {
  return base + '/__slug_search/' + encodePathSegment(section) + '/index.json'
}

export function* treeSearchFiles(model: PublicationModel) {
  const sections = new Map<string, SearchEntry[]>()
  for (const page of model.pages) {
    if (!page.tree) continue
    const entries = sections.get(page.section) ?? []
    entries.push({
      title: page.title,
      href: page.encodedPath.slice(model.site.encodedBasePath.length),
      text: page.tree.searchText,
    })
    sections.set(page.section, entries)
  }
  for (const [name, entries] of sections) {
    entries.sort((a, b) => (a.href < b.href ? -1 : a.href > b.href ? 1 : 0))
    yield {file: '__slug_search/' + name + '/index.json', json: JSON.stringify(entries)}
  }
}
