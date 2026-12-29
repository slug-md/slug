import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BookIcon,
  CommentDiscussionIcon,
  CommentIcon,
  LockIcon,
  MarkGithubIcon,
  PersonIcon,
  RssIcon,
} from '@primer/octicons-react'
import {LinkButton} from '@primer/react'
import {createContext, useContext, useState, useSyncExternalStore, type ReactNode} from 'react'
import type {Activity, Article, Viewer} from './model'
import {articleUrl, feedUrl, profileUrl} from './urls'
import {loginUrl, type LoginTarget} from './api'
import type {Filters} from './Feed'
import styles from './Community.module.css'

const subscribe = () => () => {}
const client = () => true
const server = () => false

// Readable HTML arrives before event handlers. In particular, a controlled
// textarea would lose anything typed before React takes over.
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server)
}

export function Back() {
  return (
    <a className={styles.back} href="/">
      <ArrowLeftIcon />
      All posts
    </a>
  )
}

export function SignIn({demo, ...target}: {demo: boolean} & LoginTarget) {
  return (
    <LinkButton leadingVisual={demo ? PersonIcon : MarkGithubIcon} href={loginUrl(target)}>
      {demo ? 'Demo sign in' : 'Sign in with GitHub'}
    </LinkButton>
  )
}

// Old sessions, demo accounts and unavailable images keep the identicon.
export function Avatar({id, src, size}: {id: number; src?: string | null; size?: number}) {
  const [failed, setFailed] = useState<string>()
  const dimensions = {width: size, height: size, className: size ? styles.commentAvatar : styles.avatar}
  if (src && src !== failed)
    return <img {...dimensions} src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
  const seed = Math.imul(id, 0x9e3779b1) >>> 0
  const hue = seed % 360
  const accent = 'hsl(' + hue + ' 48% 37%)'
  return (
    <svg aria-hidden="true" {...dimensions} viewBox="0 0 9 9" shapeRendering="crispEdges">
      <rect width="9" height="9" fill={'hsl(' + hue + ' 65% 88%)'} />
      {[1, 2, 3, 4, 5].map(y =>
        [0, 1, 2].map(
          x =>
            (seed & (1 << (y * 3 + x))) !== 0 && (
              <path
                key={y * 3 + x}
                d={'M' + (x + 2) + ' ' + (y + 1) + 'h1v1h-1zM' + (6 - x) + ' ' + (y + 1) + 'h1v1h-1z'}
                fill={accent}
              />
            ),
        ),
      )}
    </svg>
  )
}

// Use the same reference time and timezone for SSR and the first browser render.
export const RenderTime = createContext(0)

function timestamp(time: number, now: number) {
  const minutes = Math.floor((now - time) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes + ' min ago'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago'
  if (minutes < 2880) return 'yesterday'
  return new Date(time).toLocaleDateString('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'})
}

export function Timestamp({time}: {time: number}) {
  const now = useContext(RenderTime)
  return (
    <time dateTime={new Date(time).toISOString()} title={new Date(time).toUTCString()}>
      {timestamp(time, now)}
    </time>
  )
}

interface AuthorProps {
  author: Viewer
  createdAt?: number
  editedAt?: number | null
  locked?: boolean
}

export function Author({author, createdAt, editedAt, locked}: AuthorProps) {
  return (
    <span className={styles.author}>
      <a className={styles.identity} href={profileUrl(author)}>
        <Avatar id={author.id} src={author.avatarUrl} />
        <strong>{author.login}</strong>
      </a>
      {createdAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <Timestamp time={createdAt} />
        </>
      )}
      {editedAt != null && <span title={new Date(editedAt).toUTCString()}>edited</span>}
      {locked && (
        <span className={styles.stat}>
          <LockIcon size={14} />
          Locked
        </span>
      )}
    </span>
  )
}

export function Topic({name, filters}: {name: string; filters?: Filters}) {
  return (
    <a className={styles.topic} href={feedUrl({...filters, topic: name})}>
      {name}
    </a>
  )
}

const tabs = [
  {kind: null, label: 'All posts', Icon: RssIcon},
  {kind: 'discussion', label: 'Discussions', Icon: CommentDiscussionIcon},
  {kind: 'article', label: 'Articles', Icon: BookIcon},
]

export function PostTabs({kind, href}: {kind: string | null; href: (kind: string | null) => string}) {
  return (
    <nav className={styles.tabs} aria-label="Post type">
      {tabs.map(tab => (
        <a key={tab.label} href={href(tab.kind)} aria-current={tab.kind === kind ? 'page' : undefined}>
          <tab.Icon />
          {tab.label}
        </a>
      ))}
    </nav>
  )
}

export function ArticlePreview({
  item,
  filters,
  bookmark,
}: {
  item: Article | Extract<Activity, {kind: 'article'}>
  filters?: Filters
  bookmark?: ReactNode
}) {
  const reader = item.readable ? articleUrl(item.id, item.title) : null
  const inFeed = 'author' in item
  const Heading = inFeed ? 'h2' : 'h3'
  return (
    <article className={styles.entry}>
      {inFeed ? (
        <Author author={item.author} createdAt={item.createdAt} />
      ) : (
        <div className={styles.stat}>
          Published an article <span aria-hidden="true">·</span> <Timestamp time={item.createdAt} />
        </div>
      )}
      <Heading className={styles.title}>
        <a href={reader ?? item.canonicalUrl} rel={reader ? undefined : 'ugc noreferrer'}>
          {item.title}
          {!reader && (
            <>
              {' '}
              <ArrowUpRightIcon />
            </>
          )}
        </a>
      </Heading>
      {item.excerpt && <p className={styles.excerpt}>{item.excerpt}</p>}
      <div className={styles.actions}>
        {inFeed && item.topics.map(name => <Topic key={name} name={name} filters={filters} />)}
        <span className={styles.stat}>
          <BookIcon />
          {new URL(item.canonicalUrl).hostname}
        </span>
        {item.threadUrl && (
          <a
            className={styles.stat}
            href={reader ? reader + '#comments' : item.threadUrl}
            rel="ugc noreferrer"
            aria-label={'Comments on ' + item.title}
          >
            <CommentIcon /> Comments
          </a>
        )}
        {bookmark}
      </div>
    </article>
  )
}
