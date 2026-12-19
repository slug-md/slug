import {CalendarIcon, ClockIcon, PencilIcon, MarkGithubIcon, LinkExternalIcon} from '@primer/octicons-react'
import {Link} from '@primer/react'
import type {ArticleRecord, PageRecord} from '../build/types'
import type {ProjectEntry} from '../build/projects'
import {articleRoute} from '../lib/href'
import {formatLocalizedDate, getMessages} from '../lib/i18n'
import {NextPrimerLink} from './NextPrimerLink'
import {TopicPill} from './TopicPill'
import {RepositoryMeta} from './RepositoryMeta'
import {MermaidPanZoom} from './MermaidPanZoom'
import styles from './Listing.module.css'

export function ProjectLinks({project, lang}: {project: ProjectEntry; lang?: string}) {
  const {repository, demo, href} = project
  const source = repository?.url !== href ? repository?.url : undefined
  if (!demo && !source) return null
  const messages = getMessages(lang)
  return (
    <div className={styles.actions}>
      {source && (
        <Link className={styles.action} href={source} target="_blank" rel="noopener noreferrer">
          <MarkGithubIcon size={16} /> {messages.listing.source}
        </Link>
      )}
      {demo && (
        <Link className={styles.action} href={demo} target="_blank" rel="noopener noreferrer">
          <LinkExternalIcon size={16} /> {messages.listing.liveDemo}
        </Link>
      )}
    </div>
  )
}

function PostMeta({article, lang}: {article: ArticleRecord; lang?: string}) {
  const showModified = article.modifiedLocalDate !== article.publishedLocalDate
  const messages = getMessages(lang)
  return (
    <div className={styles.meta}>
      <span className={styles.metaItem}>
        <CalendarIcon size={16} />
        <time dateTime={article.publishedAt}>
          {messages.listing.publishedOn(formatLocalizedDate(article.publishedLocalDate, lang))}
        </time>
      </span>

      {showModified && (
        <span className={styles.metaItem}>
          <PencilIcon size={16} />
          <time dateTime={article.modifiedAt}>
            {messages.listing.modifiedOn(formatLocalizedDate(article.modifiedLocalDate, lang))}
          </time>
        </span>
      )}

      <span className={styles.metaItem}>
        <ClockIcon size={16} />
        <span>{messages.listing.readingTime(article.readingTime)}</span>
      </span>
    </div>
  )
}

type ListingProps = {title: string; intro?: PageRecord; lang?: string} & (
  {kind: 'posts'; items: ArticleRecord[]} | {kind: 'projects'; items: ProjectEntry[]}
)

export function Listing({title, intro, kind, items, lang}: ListingProps) {
  const messages = getMessages(lang)
  return (
    <section aria-label={title} data-route={kind === 'posts' ? 'posts-index' : 'projects'}>
      {intro ? (
        <header className={styles.intro} lang={intro.lang}>
          {intro.headingOnly ? (
            <h1 className={styles.heading}>{title}</h1>
          ) : (
            <div className="markdown-body listing-intro" dangerouslySetInnerHTML={{__html: intro.html}} />
          )}
          {intro.html.includes('data-mermaid-diagram="true"') && <MermaidPanZoom />}
        </header>
      ) : (
        <header className={styles.intro}>
          <h1 className={styles.heading}>{title}</h1>
        </header>
      )}
      {items.length === 0 ? (
        kind === 'posts' ? (
          <div className={styles.emptyPanel} data-posts-empty="true">
            {messages.listing.emptyPosts}
          </div>
        ) : null
      ) : (
        <ul className={styles.root}>
          {items.map((item: ArticleRecord | ProjectEntry) => {
            const post = 'publishedAt' in item
            const href = post ? articleRoute(item.stem, item.section) : item.href
            const tags = post ? item.tags : []
            return (
              <li
                key={href}
                className={styles.item}
                data-post-row={post ? item.stem : undefined}
                data-project-row={post ? undefined : href}
              >
                <h2 className={styles.title}>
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
                {item.description && <p className={styles.summary}>{item.description}</p>}
                {tags.length > 0 && (
                  <div className={styles.tags}>
                    {tags.map(tag => (
                      <TopicPill key={tag} label={tag} />
                    ))}
                  </div>
                )}
                {post ? (
                  <PostMeta article={item} lang={lang} />
                ) : (
                  <div className={styles.projectMeta}>
                    {item.repository && <RepositoryMeta repo={item.repository} />}
                    <ProjectLinks lang={lang} project={item} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
