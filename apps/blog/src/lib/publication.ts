import {decodePathSegmentStrict} from '@slug/contract'
import type {PublicationModel} from '../build/types'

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

export function rebaseModelForRuntime(model: PublicationModel, activeBasePath: string): PublicationModel {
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

// Filesystem segments come from the validated, decoded publication model.
// Never decode a URL to derive a filename. A literal "%41" is distinct from "A".
export function buildRoutes(model: PublicationModel) {
  const indexes = new Map(model.pages.filter(page => page.sectionIndex).map(page => [page.section, page]))
  return [
    {file: 'index', home: true},
    ...model.sections.map(section => ({file: section.name + '/index', section, index: indexes.get(section.name)})),
    ...[...model.articles, ...model.pages.filter(page => !page.sectionIndex)].map(article => {
      const folder = ('tree' in article && article.tree?.directory) || article.section
      return {file: folder ? folder + '/' + article.stem : article.stem, article}
    }),
  ]
}
