import {useState} from 'react'
import {Button} from '@primer/react'
import {loginUrl, request} from './api'
import type {FollowingList, FollowStatus, TopicSummary, Viewer} from './model'
import {useHydrated} from './shared'
import styles from './Community.module.css'

export function BylineFollow({
  author,
  following,
  viewer,
}: {
  author: Viewer
  following: boolean | null
  viewer: Viewer | null
}) {
  if (!viewer) return <a href={loginUrl({profile: author.id})}>Sign in to follow</a>
  return following === null ? null : <FollowButton author={author} initial={following} />
}

interface Props {
  author: FollowingList['items'][number]
  initial: boolean
  onChange?: (status: FollowStatus) => void
  size?: 'small' | 'medium'
}

export function FollowButton({author, initial, onChange, size = 'small'}: Props) {
  const name = author.login ? '@' + author.login : 'unavailable author #' + author.id
  async function save(following: boolean) {
    const status = await request<FollowStatus>('/api/following', {authorId: author.id, following})
    onChange?.(status)
    return status.following
  }
  return <FollowControl name={name} initial={initial} save={save} size={size} unavailable={!author.login} />
}

export function FollowTopic({item, onChange}: {item: TopicSummary; onChange?: (following: boolean) => void}) {
  async function save(following: boolean) {
    const status = await request<{following: boolean}>('/api/following/topics', {topic: item.topic, following})
    onChange?.(status.following)
    return status.following
  }
  return <FollowControl name={'#' + item.topic} initial={item.following} save={save} unavailable={!item.count} />
}

interface ControlProps {
  name: string
  initial: boolean
  unavailable: boolean
  size?: 'small' | 'medium'
  save: (following: boolean) => Promise<boolean>
}

function FollowControl({name, initial, unavailable, save, size = 'small'}: ControlProps) {
  const ready = useHydrated()
  const [following, setFollowing] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const action = following ? 'Unfollow' : 'Follow'
  const removed = unavailable && !following

  async function change() {
    if (busy || removed) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const next = await save(!following)
      setFollowing(next)
      setMessage((next ? 'You now follow ' : 'You unfollowed ') + name + '.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.followButton}>
      <Button
        type="button"
        size={size}
        block={size === 'medium'}
        disabled={!ready || removed}
        aria-disabled={busy || undefined}
        aria-label={removed ? undefined : action + ' ' + name}
        onClick={change}
      >
        {removed ? 'Removed' : busy ? 'Saving…' : action}
      </Button>
      <span className={styles.visuallyHidden} role="status">
        {message}
      </span>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
