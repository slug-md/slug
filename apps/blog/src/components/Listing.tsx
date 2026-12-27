import type {ArticleRecord, PageRecord} from '../build/types'
import {archiveGroups} from '../build/article-groups'
import type {ProjectEntry} from '../build/projects'
import {articleRoute} from '../lib/href'
import type {Section} from '../build/sections'
import {listingEntry} from '../lib/listing-search'
import {ListingResults, ListingText} from './ListingResults'
import {TopicPill} from './TopicPill'
import {RepositoryMeta} from './RepositoryMeta'
import {ListingFrame, PostRow, ProjectLinks} from './ListingFrame'
import styles from './Listing.module.css'

function postRow(post: ArticleRecord, versions: ArticleRecord[], lang: string) {
  const summaries = versions.map(item => ({
    href: articleRoute(item.stem, item.section),
    lang: item.lang ?? lang,
    title: item.title,
    description: item.description,
    tags: item.tags,
    readingTime: item.readingTime,
  }))
  const entries = versions.map(listingEntry)
  return {
    ...entries[0],
    href: summaries[0].href,
    alternateHrefs: summaries.slice(1).map(version => version.href),
    text: entries.map(entry => entry.text).join(' '),
    tags: Array.from(new Set(versions.flatMap(item => item.tags))),
    row: (
      <PostRow
        key={post.canonicalUrl}
        stem={post.stem}
        dates={{
          publishedAt: post.publishedAt,
          publishedLocalDate: post.publishedLocalDate,
          modifiedAt: post.modifiedAt,
          modifiedLocalDate: post.modifiedLocalDate,
        }}
        versions={summaries}
        links={post.translations?.map(({lang, label, href}) => ({lang, label, href}))}
      />
    ),
  }
}

function projectRow(item: ProjectEntry, lang: string) {
  const {href} = item
  const tags = item.repository?.topics ?? []
  return {
    ...listingEntry(item),
    href,
    row: (
      <li key={href} className={styles.item} data-project-row={href}>
        <ListingText href={href} title={item.title} description={item.description} lang={lang} />
        {tags.length > 0 && (
          <div className={styles.tags}>
            {tags.map(tag => (
              <TopicPill key={tag} label={tag} />
            ))}
          </div>
        )}
        <div className={styles.projectMeta}>
          {item.repository && <RepositoryMeta repo={item.repository} />}
          <ProjectLinks project={item} />
        </div>
      </li>
    ),
  }
}

type ListingProps = {
  title: string
  intro?: PageRecord
  lang: string
  titleKey?: Section['titleKey']
  basePath?: string
} & ({kind: 'posts'; items: ArticleRecord[]} | {kind: 'projects'; items: ProjectEntry[]})

export function Listing({title, titleKey, intro, kind, items, lang, basePath}: ListingProps) {
  const section = kind === 'posts' ? items[0]?.section : undefined
  return (
    <ListingFrame
      title={title}
      titleKey={titleKey}
      kind={kind}
      intro={intro && {headingOnly: intro.headingOnly, lang: intro.lang, html: intro.html}}
    >
      {items.length === 0 ? null : (
        <ListingResults
          key={intro?.encodedPath ?? section ?? title}
          kind={kind}
          basePath={basePath}
          section={section}
          title={title}
          titleKey={titleKey}
          items={
            kind === 'posts'
              ? archiveGroups(items).map(({post, versions}) => postRow(post, versions, lang))
              : items.map(item => projectRow(item, intro?.lang ?? lang))
          }
        />
      )}
    </ListingFrame>
  )
}
