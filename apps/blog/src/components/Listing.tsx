import {Link} from '@primer/react'
import type {ArticleRecord, PageRecord} from '../build/types'
import {archiveGroups} from '../build/article-groups'
import type {ProjectEntry} from '../build/projects'
import {articleRoute} from '../lib/href'
import type {Section} from '../build/sections'
import {NextPrimerLink} from './NextPrimerLink'
import {RepositoryMeta} from './RepositoryMeta'
import {ListingFrame, PostRow, ProjectLinks} from './ListingFrame'
import styles from './Listing.module.css'

type ListingProps = {title: string; intro?: PageRecord; lang: string; titleKey?: Section['titleKey']} & (
  {kind: 'posts'; items: ArticleRecord[]} | {kind: 'projects'; items: ProjectEntry[]}
)

export function Listing({title, titleKey, intro, kind, items, lang}: ListingProps) {
  return (
    <ListingFrame
      title={title}
      titleKey={titleKey}
      kind={kind}
      intro={intro && {headingOnly: intro.headingOnly, lang: intro.lang, html: intro.html}}
    >
      {items.length === 0 ? null : (
        <ul className={styles.root}>
          {kind === 'posts'
            ? archiveGroups(items).map(({post, versions}) => (
                <PostRow
                  key={post.canonicalUrl}
                  stem={post.stem}
                  dates={{
                    publishedAt: post.publishedAt,
                    publishedLocalDate: post.publishedLocalDate,
                    modifiedAt: post.modifiedAt,
                    modifiedLocalDate: post.modifiedLocalDate,
                  }}
                  versions={versions.map(item => ({
                    href: articleRoute(item.stem, item.section),
                    lang: item.lang ?? lang,
                    title: item.title,
                    description: item.description,
                    tags: item.tags,
                    readingTime: item.readingTime,
                  }))}
                  links={post.translations?.map(({lang, label, href}) => ({lang, label, href}))}
                />
              ))
            : items.map(item => {
                const href = item.href
                const contentLang = intro?.lang ?? lang
                return (
                  <li key={href} className={styles.item} data-project-row={href}>
                    <h2 className={styles.title} lang={contentLang}>
                      {href.startsWith('/') ? (
                        <NextPrimerLink className={styles.titleLink} href={href}>
                          {item.title}
                        </NextPrimerLink>
                      ) : (
                        <Link className={styles.titleLink} href={href} target="_blank" rel="noopener noreferrer">
                          {item.title}
                        </Link>
                      )}
                    </h2>
                    {item.description && (
                      <p className={styles.summary} lang={contentLang}>
                        {item.description}
                      </p>
                    )}
                    <div className={styles.projectMeta}>
                      {item.repository && <RepositoryMeta repo={item.repository} />}
                      <ProjectLinks project={item} />
                    </div>
                  </li>
                )
              })}
        </ul>
      )}
    </ListingFrame>
  )
}
