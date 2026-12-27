import {useState} from 'react'
import {Button, LinkButton} from '@primer/react'
import {LockIcon, TrashIcon, UnlockIcon} from '@primer/octicons-react'
import {endpoint, request, type Session} from './api'
import {postUrl} from './urls'
import type {Thread} from './model'
import {Author, Back, Like, SignIn, Topic, useHydrated} from './shared'
import {Composer} from './Composer'
import {Markdown} from './Markdown'
import styles from './Community.module.css'

export function NewPost({session}: {session: Session}) {
  return (
    <main className={styles.page}>
      <Back />
      <h1>New post</h1>
      {session.viewer ? (
        <Composer url="/api/posts" />
      ) : (
        <div className={styles.notice}>
          <SignIn demo={session.demo} create /> to start a discussion.
        </div>
      )}
    </main>
  )
}

export function DiscussionPage({initial, session, archive}: {initial: Thread; session: Session; archive: boolean}) {
  const ready = useHydrated()
  const [thread, setThread] = useState<Thread>(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const {post, comments, next} = thread
  const {viewer, moderator} = session
  const url = endpoint(post.id)
  const permalink = postUrl(post.id, post.title)

  async function perform(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function toggleLock() {
    void perform(async () => {
      await request(url, {action: 'lock', locked: !post.locked})
      setThread(current => ({...current, post: {...current.post, locked: !post.locked}}))
    })
  }

  function remove(commentId?: string) {
    if (
      !window.confirm(
        commentId ? 'Delete this comment permanently?' : 'Delete this post and all its comments permanently?',
      )
    )
      return
    void perform(async () => {
      await request(url, {action: 'delete', commentId})
      if (!commentId) location.replace('/')
      else
        setThread(current => ({
          ...current,
          post: {...current.post, commentCount: current.post.commentCount - 1},
          comments: current.comments.filter(c => c.id !== commentId),
        }))
    })
  }

  return (
    <main className={styles.page}>
      <Back />
      <article className={styles.post}>
        <h1>{post.title}</h1>
        <div className={styles.actions}>
          <Author author={post.author} createdAt={post.createdAt} locked={post.locked} />
          {post.topic && <Topic name={post.topic} />}
        </div>
        <Markdown text={post.body} />
        <div className={styles.actions}>
          <Like postId={post.id} item={post} locked={post.locked} session={session} />
          {moderator && (
            <Button
              size="small"
              leadingVisual={post.locked ? UnlockIcon : LockIcon}
              disabled={!ready || busy}
              onClick={toggleLock}
            >
              {post.locked ? 'Unlock' : 'Lock'} discussion
            </Button>
          )}
          {(moderator || viewer?.id === post.author.id) && (
            <Button size="small" leadingVisual={TrashIcon} disabled={!ready || busy} onClick={() => remove()}>
              Delete post
            </Button>
          )}
        </div>
      </article>
      <section aria-labelledby="comments">
        <h2 id="comments" className={styles.count}>
          {post.commentCount} {post.commentCount === 1 ? 'comment' : 'comments'}
        </h2>
        {error && <p role="alert">{error}</p>}
        {next && (
          <LinkButton block href={permalink + '?cursor=' + encodeURIComponent(next) + '#comments'}>
            Earlier comments
          </LinkButton>
        )}
        {comments.map(comment => (
          <article key={comment.id} id={'comment-' + comment.id} className={styles.reply}>
            <div className={styles.byline}>
              <Author author={comment.author} createdAt={comment.createdAt} />
              {comment.author.id === post.author.id && <span className={styles.badge}>Author</span>}
            </div>
            <div className={styles.replyBody}>
              <Markdown text={comment.body} />
              <div className={styles.actions}>
                <Like postId={post.id} commentId={comment.id} item={comment} locked={post.locked} session={session} />
                {(moderator || viewer?.id === comment.author.id) && (
                  <Button size="small" disabled={!ready || busy} onClick={() => remove(comment.id)}>
                    Delete comment
                  </Button>
                )}
              </div>
            </div>
          </article>
        ))}
        {archive ? (
          <LinkButton block href={permalink + '#comments'}>
            Latest comments
          </LinkButton>
        ) : post.locked ? (
          <p className={styles.notice}>
            <LockIcon />
            This discussion is locked.
          </p>
        ) : viewer ? (
          <Composer
            url={url}
            onComment={comment =>
              setThread(current => ({
                ...current,
                post: {...current.post, commentCount: current.post.commentCount + 1},
                comments: [...current.comments, comment],
              }))
            }
          />
        ) : (
          <div className={styles.notice}>
            <SignIn demo={session.demo} post={post.id} /> to join the conversation.
          </div>
        )}
      </section>
    </main>
  )
}
