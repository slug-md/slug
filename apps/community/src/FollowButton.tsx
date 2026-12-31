import {createSignal} from 'solid-js'
import {Button} from './controls/Fields'
import {loginUrl, request} from './api'
import type {FollowingList, FollowStatus, TopicSummary, Viewer} from './model'
import {useHydrated} from './shared'
import styles from './Community.module.css'

export function BylineFollow(props: {author: Viewer; following: boolean | null; viewer: Viewer | null}) {
  return (
    <>
      {!props.viewer ? (
        <a href={loginUrl({profile: props.author.id})}>Sign in to follow</a>
      ) : (
        props.following !== null && <FollowButton author={props.author} initial={props.following} />
      )}
    </>
  )
}

interface Props {
  author: FollowingList['items'][number]
  initial: boolean
  onChange?: (status: FollowStatus) => void
  size?: 'small' | 'medium'
}

export function FollowButton(props: Props) {
  const name = () => (props.author.login ? '@' + props.author.login : 'unavailable author #' + props.author.id)
  async function save(following: boolean) {
    const status = await request<FollowStatus>('/api/following', {authorId: props.author.id, following})
    props.onChange?.(status)
    return status.following
  }
  return (
    <FollowControl
      name={name()}
      initial={props.initial}
      save={save}
      size={props.size}
      unavailable={!props.author.login}
    />
  )
}

export function FollowTopic(props: {item: TopicSummary; onChange?: (following: boolean) => void}) {
  async function save(following: boolean) {
    const status = await request<{following: boolean}>('/api/following/topics', {topic: props.item.topic, following})
    props.onChange?.(status.following)
    return status.following
  }
  return (
    <FollowControl
      name={'#' + props.item.topic}
      initial={props.item.following}
      save={save}
      unavailable={!props.item.count}
    />
  )
}

interface ControlProps {
  name: string
  initial: boolean
  unavailable: boolean
  size?: 'small' | 'medium'
  save: (following: boolean) => Promise<boolean>
}

function FollowControl(props: ControlProps) {
  const ready = useHydrated()
  const [following, setFollowing] = createSignal(() => props.initial)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const [message, setMessage] = createSignal('')
  const action = () => (following() ? 'Unfollow' : 'Follow')
  const removed = () => props.unavailable && !following()
  const label = () => (removed() ? undefined : action() + ' ' + props.name)
  const caption = () => (removed() ? 'Removed' : busy() ? 'Saving…' : action())

  async function change() {
    if (busy() || removed()) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const next = await props.save(!following())
      setFollowing(next)
      setMessage((next ? 'You now follow ' : 'You unfollowed ') + props.name + '.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class={styles.followButton}>
      <Button
        type="button"
        size={props.size ?? 'small'}
        block={props.size === 'medium'}
        disabled={!ready() || removed()}
        aria-disabled={busy() ? 'true' : undefined}
        aria-label={label()}
        onClick={change}
      >
        {caption()}
      </Button>
      <span class={styles.visuallyHidden} role="status">
        {message()}
      </span>
      {error() && <p role="alert">{error()}</p>}
    </div>
  )
}
