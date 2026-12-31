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
} from './controls/Icons'
import {LinkButton} from './controls/Fields'
import {createContext, createSignal, getOwner, isDisposed, onSettled, Show, useContext} from 'solid-js'
import {dynamic, type JSX} from '@solidjs/web'
import type {Activity, Article, Viewer} from './model'
import {articleUrl, feedUrl, profileUrl} from './urls'
import {loginUrl, type LoginTarget} from './api'
import type {Filters} from './Feed'
import styles from './Community.module.css'

// Keep write controls disabled until their handlers are attached.
export function useHydrated() {
  const [ready, setReady] = createSignal(false)
  onSettled(() => {
    setReady(true)
  })
  return ready
}

// A write can finish after the router has replaced the page that started it.
// Only the current page should redirect, update history or move focus.
export function usePageActive() {
  const owner = getOwner()
  return () => owner !== null && !isDisposed(owner)
}

export function Back() {
  return (
    <a class={styles.back} href="/">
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
  const [failed, setFailed] = createSignal(false)
  const dimensions = {width: size, height: size, class: size ? styles.commentAvatar : styles.avatar}
  const seed = Math.imul(id, 0x9e3779b1) >>> 0
  const hue = seed % 360
  const accent = 'hsl(' + hue + ' 48% 37%)'
  return (
    <Show
      when={src && !failed()}
      fallback={
        <svg aria-hidden="true" {...dimensions} viewBox="0 0 9 9" shape-rendering="crispEdges">
          <rect width="9" height="9" fill={'hsl(' + hue + ' 65% 88%)'} />
          {[1, 2, 3, 4, 5].map(y =>
            [0, 1, 2].map(
              x =>
                (seed & (1 << (y * 3 + x))) !== 0 && (
                  <path
                    d={'M' + (x + 2) + ' ' + (y + 1) + 'h1v1h-1zM' + (6 - x) + ' ' + (y + 1) + 'h1v1h-1z'}
                    fill={accent}
                  />
                ),
            ),
          )}
        </svg>
      }
    >
      <img {...dimensions} src={src ?? undefined} alt="" referrerpolicy="no-referrer" onError={() => setFailed(true)} />
    </Show>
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
    <time datetime={new Date(time).toISOString()} title={new Date(time).toUTCString()}>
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

export function Author(props: AuthorProps) {
  const {author, createdAt} = props
  return (
    <span class={styles.author}>
      <a class={styles.identity} href={profileUrl(author)}>
        <Avatar id={author.id} src={author.avatarUrl} />
        <strong>{author.login}</strong>
      </a>
      {createdAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <Timestamp time={createdAt} />
        </>
      )}
      {props.editedAt != null && <span title={new Date(props.editedAt).toUTCString()}>edited</span>}
      {props.locked && (
        <span class={styles.stat}>
          <LockIcon size={14} />
          Locked
        </span>
      )}
    </span>
  )
}

export function Topic(props: {name: string; filters?: Filters}) {
  return (
    <a class={styles.topic} href={feedUrl({...props.filters, topic: props.name})}>
      {props.name}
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
    <nav class={styles.tabs} aria-label="Post type">
      {tabs.map(tab => (
        <a href={href(tab.kind)} aria-current={tab.kind === kind ? 'page' : undefined}>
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
  bookmark?: JSX.Element
}) {
  const reader = item.readable ? articleUrl(item.id, item.title) : null
  const inFeed = 'author' in item
  const Heading = dynamic(() => (inFeed ? 'h2' : 'h3'))
  return (
    <article class={styles.entry}>
      {inFeed ? (
        <Author author={item.author} createdAt={item.createdAt} />
      ) : (
        <div class={styles.stat}>
          Published an article <span aria-hidden="true">·</span> <Timestamp time={item.createdAt} />
        </div>
      )}
      <Heading class={styles.title}>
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
      {item.excerpt && <p class={styles.excerpt}>{item.excerpt}</p>}
      <div class={styles.actions}>
        {inFeed && item.topics.map(name => <Topic name={name} filters={filters} />)}
        <span class={styles.stat}>
          <BookIcon />
          {new URL(item.canonicalUrl).hostname}
        </span>
        {item.threadUrl && (
          <a
            class={styles.stat}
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
