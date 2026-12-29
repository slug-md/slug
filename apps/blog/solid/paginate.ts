import {encodePathSegment} from '@slug/contract'
import {archiveGroups} from '../src/build/article-groups'
import {formatSiteLocalDate} from '../src/build/dates'
import type {ArticleRecord, PageRecord, PublicationModel} from '../src/build/types'
import {activity, rollingStart} from '../src/lib/archive'
import {PAGE_SIZE, pageDirectory, pageSlice} from '../src/lib/pagination'
import type {buildRoutes} from '../src/lib/publication'
import type {ActivitySummary, Content, Pagination, Post} from './data'
import {treeData} from './tree-data'

export type Route = ReturnType<typeof buildRoutes>[number]

function postSummary(a: ArticleRecord): Post {
  return {
    section: a.section,
    stem: a.stem,
    encodedPath: a.encodedPath,
    title: a.title,
    description: a.description,
    author: a.author,
    lang: a.lang,
    tags: a.tags,
    publishedAt: a.publishedAt,
    publishedLocalDate: a.publishedLocalDate,
    modifiedAt: a.modifiedAt,
    modifiedLocalDate: a.modifiedLocalDate,
    readingTime: a.readingTime,
    translations: a.translations,
  }
}

function frequencies(values: string[]) {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts]
}

export function* pages(
  model: PublicationModel,
  route: Route,
  version: string,
  write: (file: string, body: string) => void,
): Generator<Content> {
  const base = model.site.encodedBasePath
  const section = 'section' in route ? route.section.name : undefined
  const segment = section && encodePathSegment(section)
  const first = base + (segment ? '/' + segment : '') + '/'
  const directory = base + '/' + pageDirectory(segment)
  function index(name: string, items: unknown[]) {
    write(base + '/' + pageDirectory(section) + '/' + name + '.json', JSON.stringify({version, items}))
  }
  // Render backwards so the exact cost of the Next link is known for prefetch.
  function* slices<T>(items: T[]) {
    const total = items.length
    if (total <= PAGE_SIZE) {
      yield {slice: items, pagination: undefined}
      return
    }
    for (let current = Math.ceil(total / PAGE_SIZE); current >= 1; current--) {
      const pagination: Pagination = {current, total, first, directory, version}
      yield {slice: pageSlice(items, current), pagination}
    }
  }

  if ('home' in route) {
    const today = formatSiteLocalDate(model.commitInstant, model.site.timezone)
    const posts = model.articles.map(a => ({
      lang: a.lang,
      section: a.section,
      stem: a.stem,
      encodedPath: a.encodedPath,
      title: a.title,
      description: a.translationOf ? undefined : a.description,
      translationLabel: a.translationOf
        ? a.translations?.find(v => v.canonicalUrl === a.canonicalUrl)?.label
        : undefined,
      publishedAt: a.publishedAt,
      publishedLocalDate: a.publishedLocalDate,
    }))
    let summary: ActivitySummary | undefined
    if (posts.length > PAGE_SIZE) {
      const {countsByDate, totalTranslations} = activity(posts)
      const byYear = Object.groupBy(posts, post => post.publishedLocalDate.slice(0, 4))
      for (const [year, events] of Object.entries(byYear)) index(year, events!)
      // The rolling graph moves forward after publication. Retain future days too.
      const start = rollingStart(today)
      summary = {
        years: Object.keys(byYear),
        translations: totalTranslations,
        days: [...countsByDate]
          .filter(([date]) => date >= start)
          .map(([date, day]) => [date, day.count, day.translations]),
      }
    }
    for (const {slice, pagination} of slices(posts)) {
      yield {
        kind: 'home',
        today,
        readme: model.profileReadme,
        showcase: model.showcase,
        posts: slice,
        pagination,
        activity: summary,
      }
    }
    return
  }
  const page: PageRecord | undefined = 'section' in route ? route.index : route.article
  if (page?.tree) {
    yield {kind: 'tree', page, tree: treeData(model, page)}
  } else if ('section' in route) {
    const {section, index: intro} = route
    const shared = {title: intro?.title ?? section.title, titleKey: section.titleKey, intro}
    if (section.kind === 'posts') {
      const groups = archiveGroups(model.articles.filter(a => a.section === section.name))
      const items = groups.map(group => group.versions.map(postSummary))
      let facets
      if (items.length > PAGE_SIZE) {
        index('all', items)
        facets = {
          tag: frequencies(items.flatMap(versions => [...new Set(versions.flatMap(item => item.tags))])),
          year: frequencies(items.map(([post]) => post.publishedLocalDate.slice(0, 4))),
        }
      }
      for (const {slice, pagination} of slices(items))
        yield {...shared, kind: 'posts', items: slice, pagination, facets}
    } else yield {...shared, kind: 'projects'}
  } else if (page?.projects) yield {kind: 'projects', title: page.title, intro: page}
  else yield {kind: 'article', article: route.article}
}
