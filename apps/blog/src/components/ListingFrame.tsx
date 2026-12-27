'use client'

import {CalendarIcon, ClockIcon, GlobeIcon, PencilIcon, MarkGithubIcon, LinkExternalIcon} from '@primer/octicons-react'
import {Link} from '@primer/react'
import type {ArticleRecord, ArticleTranslation, PageRecord} from '../build/types'
import type {ProjectEntry} from '../build/projects'
import {formatLocalizedDate} from '../lib/i18n'
import {useLanguage} from './LanguageProvider'
import type {Section} from '../build/sections'
import type {ReactNode} from 'react'
import {MermaidPanZoom} from './MermaidPanZoom'
import {NextPrimerLink} from './NextPrimerLink'
import {ListingText, useListingMatches} from './ListingResults'
import {TopicPill} from './TopicPill'
import styles from './Listing.module.css'

export function ProjectLinks({project}: {project: ProjectEntry}) {
  const {messages} = useLanguage()
  const {repository, demo, href} = project
  const source = repository?.url !== href ? repository?.url : undefined
  if (!demo && !source) return null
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

type PostDates = Pick<ArticleRecord, 'publishedAt' | 'modifiedAt' | 'publishedLocalDate' | 'modifiedLocalDate'>
type PostVersion = Pick<ArticleRecord, 'title' | 'description' | 'tags' | 'readingTime'> & {lang: string; href: string}

function versionFor(versions: PostVersion[], lang: string) {
  const exact = versions.find(version => version.lang === lang)
  if (exact) return exact
  // Match regional variants without switching writing systems (e.g. zh-Hans and zh-CN).
  const target = new Intl.Locale(lang).maximize()
  return versions.find(version => {
    const locale = new Intl.Locale(version.lang).maximize()
    return locale.language === target.language && locale.script === target.script
  })
}

export function PostRow({
  stem,
  dates,
  versions,
  links,
}: {
  stem: string
  dates: PostDates
  versions: PostVersion[]
  links?: Pick<ArticleTranslation, 'href' | 'lang' | 'label'>[]
}) {
  const {lang, siteLang, messages} = useLanguage()
  const matches = useListingMatches()
  const preferred =
    versions.length === 1 ? versions[0] : (versionFor(versions, lang) ?? versionFor(versions, siteLang) ?? versions[0])
  const post =
    matches && !matches.has(preferred.href)
      ? (versions.find(version => matches.has(version.href)) ?? preferred)
      : preferred
  return (
    <li className={styles.item} data-post-row={stem}>
      <ListingText href={post.href} title={post.title} description={post.description} lang={post.lang} />
      {post.tags.length > 0 && (
        <div className={styles.tags} lang={post.lang}>
          {post.tags.map(tag => (
            <TopicPill key={tag} label={tag} />
          ))}
        </div>
      )}
      <PostMeta {...dates} readingTime={post.readingTime} />
      {links && (
        <div className={styles.languages} role="group" aria-label={messages.controls.articleLanguage}>
          <GlobeIcon size={16} />
          {links.map(link => (
            <NextPrimerLink key={link.lang} href={link.href} hrefLang={link.lang} lang={link.lang} dir="auto">
              {link.label}
            </NextPrimerLink>
          ))}
        </div>
      )}
    </li>
  )
}

function PostMeta(article: PostDates & {readingTime: number}) {
  const {messages, lang} = useLanguage()
  const showModified = article.modifiedLocalDate !== article.publishedLocalDate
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

export function ListingFrame({
  title,
  titleKey,
  intro,
  kind,
  children,
}: {
  title: string
  titleKey?: Section['titleKey']
  intro?: Pick<PageRecord, 'headingOnly' | 'lang' | 'html'>
  kind: 'posts' | 'projects'
  children: ReactNode
}) {
  const {messages, siteLang} = useLanguage()
  const heading = titleKey ? messages.nav[titleKey] : title
  return (
    <section aria-label={heading} data-route={kind === 'posts' ? 'posts-index' : 'projects'}>
      <header className={styles.intro}>
        {(!intro || intro.headingOnly || titleKey) && (
          <h1 className={styles.heading} lang={titleKey ? undefined : (intro?.lang ?? siteLang)}>
            {heading}
          </h1>
        )}
        {intro && !intro.headingOnly && (
          <div
            className="markdown-body listing-intro"
            lang={intro.lang ?? siteLang}
            dangerouslySetInnerHTML={{__html: intro.html}}
          />
        )}
        {intro?.html.includes('data-mermaid-diagram="true"') && <MermaidPanZoom />}
      </header>
      {children ??
        (kind === 'posts' && (
          <div className={styles.emptyPanel} data-posts-empty="true">
            {messages.listing.emptyPosts}
          </div>
        ))}
    </section>
  )
}
