import {ArrowLeftIcon, HeartFillIcon, HeartIcon, LockIcon, MarkGithubIcon, PersonIcon} from '@primer/octicons-react'
import {LinkButton} from '@primer/react'
import {createContext, useContext, useState, useSyncExternalStore} from 'react'
import type {Viewer} from './model'
import {feedUrl} from './urls'
import {endpoint, loginUrl, request, type Session} from './api'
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

export function SignIn({demo, post, create}: {demo: boolean; post?: string; create?: boolean}) {
  return (
    <LinkButton leadingVisual={demo ? PersonIcon : MarkGithubIcon} href={loginUrl(post, create)}>
      {demo ? 'Demo sign in' : 'Sign in with GitHub'}
    </LinkButton>
  )
}

// A small pixel identicon keeps fixture users and deleted GitHub profiles
// readable without a separate network request for every author.
function Avatar({id}: {id: number}) {
  const seed = Math.imul(id, 0x9e3779b1) >>> 0
  const hue = seed % 360
  const accent = 'hsl(' + hue + ' 48% 37%)'
  return (
    <svg aria-hidden="true" className={styles.avatar} viewBox="0 0 9 9" shapeRendering="crispEdges">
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

export function Author({author, createdAt, locked}: {author: Viewer; createdAt?: number; locked?: boolean}) {
  const now = useContext(RenderTime)
  return (
    <span className={styles.author}>
      <Avatar id={author.id} />
      <strong>{author.login}</strong>
      {createdAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <time dateTime={new Date(createdAt).toISOString()} title={new Date(createdAt).toUTCString()}>
            {timestamp(createdAt, now)}
          </time>
        </>
      )}
      {locked && (
        <span className={styles.stat}>
          <LockIcon size={14} />
          Locked
        </span>
      )}
    </span>
  )
}

export function Topic({name}: {name: string}) {
  return (
    <a className={styles.topic} href={feedUrl({topic: name})}>
      {name}
    </a>
  )
}

interface LikeProps {
  postId: string
  commentId?: string
  locked: boolean
  session: Session
  item: {liked: boolean; likeCount: number}
}

export function Like({postId, commentId, locked, session, item}: LikeProps) {
  const ready = useHydrated()
  const [liked, setLiked] = useState(item.liked)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const count = item.likeCount + Number(liked) - Number(item.liked)
  const label = (liked ? 'Unlike' : 'Like') + (commentId ? ' comment' : ' post')
  async function toggle() {
    setError('')
    setSaving(true)
    try {
      await request(endpoint(postId), {action: 'like', commentId, liked: !liked})
      setLiked(!liked)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const content = (
    <>
      {liked ? <HeartFillIcon /> : <HeartIcon />} {count}
    </>
  )
  if (locked)
    return (
      <span aria-label={count + ' likes'} className={styles.stat}>
        {content}
      </span>
    )
  if (!session.viewer)
    return (
      <a className={styles.stat} href={loginUrl(postId)} aria-label={'Sign in to like, ' + count + ' likes'}>
        {content}
      </a>
    )
  return (
    <>
      <button
        className={styles.stat}
        type="button"
        disabled={!ready || saving}
        onClick={toggle}
        aria-pressed={liked}
        aria-label={label + ', ' + count + ' likes'}
      >
        {content}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  )
}
