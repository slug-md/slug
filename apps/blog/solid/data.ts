import type {ArticleRecord, PageRecord, PublicationModel} from '../src/build/types'
import type {Section} from '../src/build/sections'
import type {treeData} from './tree-data'
import type {TimelineEntry} from '../src/lib/archive'

export type Site = Pick<PublicationModel, 'site' | 'nav' | 'searchCacheTag'>
export interface Pagination {
  current: number
  total: number
  first: string
  directory: string
  version: string
}

export type Post = Pick<
  ArticleRecord,
  | 'section'
  | 'stem'
  | 'encodedPath'
  | 'title'
  | 'description'
  | 'author'
  | 'lang'
  | 'tags'
  | 'publishedAt'
  | 'publishedLocalDate'
  | 'modifiedAt'
  | 'modifiedLocalDate'
  | 'readingTime'
  | 'translations'
>
// Original followed by all of its translations, even at a page boundary.
export type PostGroup = Post[]
export interface Facets {
  tag: [string, number][]
  year: [string, number][]
}
export interface ActivitySummary {
  years: string[]
  translations: number
  days: [date: string, count: number, translations: number][]
}

export type Content =
  | {
      kind: 'home'
      today: string
      posts: TimelineEntry[]
      pagination?: Pagination
      activity?: ActivitySummary
      showcase: PublicationModel['showcase']
      readme: PublicationModel['profileReadme']
    }
  | {
      kind: 'posts'
      title: string
      titleKey?: Section['titleKey']
      intro?: PageRecord
      items: PostGroup[]
      pagination?: Pagination
      facets?: Facets
    }
  | {kind: 'projects'; title: string; titleKey?: Section['titleKey']; intro?: PageRecord}
  | {kind: 'tree'; page: PageRecord; tree: ReturnType<typeof treeData>}
  | {kind: 'article'; article: ArticleRecord | PageRecord}
  | {kind: 'missing'}
export interface Page {
  path: string
  title: string
  head: string
  content: Content
  /** Encoded path to uncompressed route bytes for eligible links in this view. */
  prefetch?: Record<string, number>
}
export interface Boot {
  site: Site
  initial: Page
  version: string
}

// The prerendered body is already in the document. Only route requests
// need to carry it as a string. Keep this mapping identical on both sides.
export function markdown(content: Content) {
  switch (content.kind) {
    case 'article':
      return content.article
    case 'tree':
      return content.page
    case 'home':
      return content.readme
    case 'projects':
    case 'posts':
      return content.intro?.headingOnly ? undefined : content.intro
    case 'missing':
      return undefined
  }
}
