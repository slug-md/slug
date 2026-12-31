import {createSignal} from 'solid-js'
import {Reactions} from 'comments/Reactions'
import type {ReactionContent} from '@slug/contract'
import {endpoint, loginUrl, request, type Session} from './api'
import type {Discussion, Engagement, Reply} from './model'
import {useHydrated} from './shared'

interface Props {
  post: Discussion
  comment?: Reply
  session: Session
  onChange: (value: Engagement) => void
}

type Change = {action: 'upvote'; upvoted: boolean} | {action: 'react'; content: ReactionContent; reacted: boolean}

export function ForumReactions(props: Props) {
  const ready = useHydrated()
  const [error, setError] = createSignal('')
  const item = () => props.comment ?? props.post
  const canWrite = () => ready() && !!props.session.viewer && !props.post.locked
  const label = () =>
    props.comment
      ? (props.comment.parent ? 'Reactions to reply by @' : 'Votes and reactions on comment by @') +
        props.comment.author.login
      : 'Votes and reactions on ' + props.post.title

  async function save(change: Change) {
    setError('')
    try {
      const updated = await request<Engagement>(endpoint(props.post.id), {...change, commentId: props.comment?.id})
      props.onChange(updated)
    } catch (e) {
      // Keep the last confirmed state. The shared controls roll back the optimistic change.
      setError((e as Error).message)
    }
  }

  return (
    <div role="group" aria-label={label()}>
      <Reactions
        upvoteCount={item().upvoteCount}
        viewerHasUpvoted={item().viewerHasUpvoted}
        reactionGroups={item().reactionGroups}
        canUpvote={canWrite() && !props.comment?.parent}
        canReact={canWrite()}
        signInUrl={!props.session.viewer && !props.post.locked ? loginUrl({post: props.post.id}) : undefined}
        onToggleUpvote={upvoted => save({action: 'upvote', upvoted})}
        onToggleReaction={(content, reacted) => save({action: 'react', content, reacted})}
      />
      {error() && <p role="alert">{error()}</p>}
    </div>
  )
}
