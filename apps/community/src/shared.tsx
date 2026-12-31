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
import {createContext, createMemo, createSignal, For, getOwner, isDisposed, onSettled, Show, useContext} from 'solid-js'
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

export function SignIn(props: {demo: boolean} & LoginTarget) {
  return (
    <LinkButton leadingVisual={props.demo ? PersonIcon : MarkGithubIcon} href={loginUrl(props)}>
      {props.demo ? 'Demo sign in' : 'Sign in with GitHub'}
    </LinkButton>
  )
}

// Mirror the three seed bits in each row to draw a 5 × 5 identicon.
function identiconPath(seed: number) {
  let path = ''
  for (let y = 1; y <= 5; y++) {
    for (let x = 0; x < 3; x++) {
      if (!(seed & (1 << (y * 3 + x)))) continue
      path += 'M' + (x + 2) + ' ' + (y + 1) + 'h1v1h-1z'
      if (x < 2) path += 'M' + (6 - x) + ' ' + (y + 1) + 'h1v1h-1z'
    }
  }
  return path
}

// Old sessions, demo accounts and unavailable images keep the identicon.
export function Avatar(props: {id: number; src?: string | null; size?: number}) {
  const [failed, setFailed] = createSignal<string>()
  const avatarClass = () => (props.size ? styles.commentAvatar : styles.avatar)
  const seed = () => Math.imul(props.id, 0x9e3779b1) >>> 0
  const hue = () => seed() % 360
  return (
    <Show
      when={props.src && props.src !== failed()}
      fallback={
        <svg
          aria-hidden="true"
          width={props.size}
          height={props.size}
          class={avatarClass()}
          viewBox="0 0 9 9"
          shape-rendering="crispEdges"
        >
          <rect width="9" height="9" fill={'hsl(' + hue() + ' 65% 88%)'} />
          <path d={identiconPath(seed())} fill={'hsl(' + hue() + ' 48% 37%)'} />
        </svg>
      }
    >
      <img
        width={props.size}
        height={props.size}
        class={avatarClass()}
        src={props.src ?? undefined}
        alt=""
        referrerpolicy="no-referrer"
        onError={() => setFailed(props.src ?? undefined)}
      />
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

export function Timestamp(props: {time: number}) {
  const now = useContext(RenderTime)
  return (
    <time datetime={new Date(props.time).toISOString()} title={new Date(props.time).toUTCString()}>
      {timestamp(props.time, now)}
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
  return (
    <span class={styles.author}>
      <a class={styles.identity} href={profileUrl(props.author)}>
        <Avatar id={props.author.id} src={props.author.avatarUrl} />
        <strong>{props.author.login}</strong>
      </a>
      {props.createdAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <Timestamp time={props.createdAt} />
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

export function PostTabs(props: {kind: string | null; href: (kind: string | null) => string}) {
  return (
    <nav class={styles.tabs} aria-label="Post type">
      <For each={tabs}>
        {tab => (
          <a href={props.href(tab.kind)} aria-current={tab.kind === props.kind ? 'page' : undefined}>
            <tab.Icon />
            {tab.label}
          </a>
        )}
      </For>
    </nav>
  )
}

export function ArticlePreview(props: {
  item: Article | Extract<Activity, {kind: 'article'}>
  filters?: Filters
  bookmark?: JSX.Element
}) {
  const reader = createMemo(() => (props.item.readable ? articleUrl(props.item.id, props.item.title) : null))
  const Heading = dynamic(() => ('author' in props.item ? 'h2' : 'h3'))
  return (
    <article class={styles.entry}>
      {'author' in props.item ? (
        <Author author={props.item.author} createdAt={props.item.createdAt} />
      ) : (
        <div class={styles.stat}>
          Published an article <span aria-hidden="true">·</span> <Timestamp time={props.item.createdAt} />
        </div>
      )}
      <Heading class={styles.title}>
        <a href={reader() ?? props.item.canonicalUrl} rel={reader() ? undefined : 'ugc noreferrer'}>
          {props.item.title}
          {!reader() && (
            <>
              {' '}
              <ArrowUpRightIcon />
            </>
          )}
        </a>
      </Heading>
      {props.item.excerpt && <p class={styles.excerpt}>{props.item.excerpt}</p>}
      <div class={styles.actions}>
        {'author' in props.item && (
          <For each={props.item.topics}>{name => <Topic name={name} filters={props.filters} />}</For>
        )}
        <span class={styles.stat}>
          <BookIcon />
          {new URL(props.item.canonicalUrl).hostname}
        </span>
        {props.item.threadUrl && (
          <a
            class={styles.stat}
            href={reader() ? reader() + '#comments' : props.item.threadUrl}
            rel="ugc noreferrer"
            aria-label={'Comments on ' + props.item.title}
          >
            <CommentIcon /> Comments
          </a>
        )}
        {props.bookmark}
      </div>
    </article>
  )
}
