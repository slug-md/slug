import {useState} from 'react'
import {Button} from '@primer/react'
import {loginUrl, request} from './api'
import type {FollowingList, FollowStatus, Viewer} from './model'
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
  const ready = useHydrated()
  const [following, setFollowing] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const name = author.login ? '@' + author.login : 'unavailable author #' + author.id
  const action = following ? 'Unfollow' : 'Follow'
  const removed = !author.login && !following

  async function change() {
    if (busy || removed) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const status = await request<FollowStatus>('/api/following', {authorId: author.id, following: !following})
      setFollowing(status.following)
      setMessage((status.following ? 'You now follow ' : 'You unfollowed ') + name + '.')
      onChange?.(status)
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
