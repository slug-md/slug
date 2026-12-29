import {useRef, useState, type MouseEvent} from 'react'
import {ActionList, ActionMenu, Button, IconButton, Link, LinkButton} from '@primer/react'
import {KebabHorizontalIcon, LockIcon, PencilIcon, ReplyIcon, TrashIcon, UnlockIcon} from '@primer/octicons-react'
import {
  CommentFrame,
  CommentHeader,
  ReplyItem,
  ReplyPrompt,
  ReplyTimeline,
  commentStyles as card,
} from '@slug/comment-ui/CommentCard'
import {endpoint, request, type Session} from './api'
import {commentUrl, postUrl, profileUrl} from './urls'
import type {Reply, Thread} from './model'
import {Author, Avatar, Back, SignIn, Timestamp, Topic, useHydrated} from './shared'
import {ForumReactions} from './ForumReactions'
import {BylineFollow} from './FollowButton'
import {BookmarkButton} from './BookmarkButton'
import {Composer, type Draft} from './Composer'
import {Markdown} from './Markdown'
import {Metadata} from './Metadata'
import styles from './Community.module.css'

export function NewPost({session, topic}: {session: Session; topic: string}) {
  async function publish(draft: Draft) {
    const {id} = await request<{id: string}>('/api/posts', draft)
    location.replace(postUrl(id, draft.title))
  }
  return (
    <main className={styles.page}>
      <Back />
      <h1>New post</h1>
      {session.viewer ? (
        <Composer kind="post" url="/api/posts" onSubmit={publish} defaultTopic={topic} />
      ) : (
        <div className={styles.notice}>
          <SignIn demo={session.demo} create topic={topic} /> to start a discussion.
        </div>
      )}
    </main>
  )
}

// Page by creation time so a busy conversation cannot make one response
// unbounded. Group the replies present here and link back to off-page parents.
function conversation(comments: Reply[]) {
  const groups: {root: Reply; replies: Reply[]}[] = []
  const timelines = new Map<string, Reply[]>()
  // Parents precede their children. Keep deeper conversations on one timeline
  // and show each reply's exact target without indenting the editor further.
  for (const comment of comments) {
    const replies = comment.parent && timelines.get(comment.parent.id)
    if (replies) {
      replies.push(comment)
      timelines.set(comment.id, replies)
    } else {
      const group = {root: comment, replies: []}
      groups.push(group)
      timelines.set(comment.id, group.replies)
    }
  }
  return groups
}

interface Props {
  initial: Thread
  following: boolean | null
  session: Session
  archive: boolean
  canonical: string
}

export function DiscussionPage({initial, session, following, archive, canonical}: Props) {
  const ready = useHydrated()
  const [thread, setThread] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editor, setEditor] = useState<{kind: 'edit' | 'reply'; id: string} | null>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const {post, comments, next} = thread
  const {viewer, moderator} = session
  const url = endpoint(post.id)
  const permalink = postUrl(post.id, post.title)
  const pageUrl = new URL(canonical)
  pageUrl.pathname = permalink
  const blocked = !ready || busy || !!editor

  function open(event: MouseEvent<HTMLButtonElement>, kind: 'edit' | 'reply', id: string) {
    opener.current = event.currentTarget
    setEditor({kind, id})
  }

  function close() {
    setEditor(null)
    requestAnimationFrame(() => opener.current?.focus())
  }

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
        commentId
          ? 'Delete this comment permanently? Its replies will remain.'
          : 'Delete this post and all its comments permanently?',
      )
    )
      return
    void perform(async () => {
      await request(url, {action: 'delete', commentId})
      if (!commentId) return location.replace('/')
      if (new URLSearchParams(location.search).get('comment') === commentId)
        return location.replace(permalink + '#comments')
      setThread(current => ({
        ...current,
        post: {...current.post, commentCount: current.post.commentCount - 1},
        comments: current.comments
          .filter(c => c.id !== commentId)
          .map(c => (c.parent?.id === commentId ? {...c, parent: null, upvoteCount: 0, viewerHasUpvoted: false} : c)),
      }))
    })
  }

  async function editPost(draft: Draft) {
    const {editedAt} = await request<{editedAt: number}>(url, {action: 'edit', editedAt: post.editedAt, ...draft})
    setThread(current => ({
      ...current,
      post: {...current.post, ...draft, topic: draft.topic || null, excerpt: draft.body.slice(0, 240), editedAt},
    }))
    // Keep other unsent drafts intact when the title changes the permalink.
    history.replaceState(history.state, '', postUrl(post.id, draft.title) + location.search + location.hash)
    close()
  }

  async function editComment(comment: Reply, body: string) {
    const {editedAt} = await request<{editedAt: number}>(url, {
      action: 'edit',
      commentId: comment.id,
      body,
      editedAt: comment.editedAt,
    })
    setThread(current => ({
      ...current,
      comments: current.comments.map(c => (c.id === comment.id ? {...c, body, editedAt} : c)),
    }))
    close()
  }

  async function addComment(body: string, parentId?: string) {
    const comment = await request<Reply>(url, {action: 'comment', body, parentId})
    setThread(current => ({
      ...current,
      post: {...current.post, commentCount: current.post.commentCount + 1},
      comments: [...current.comments, comment],
    }))
    if (parentId) {
      setEditor(null)
      // A fresh reply is newer than the archive cursor or focused comment.
      // Refreshing should return to the reply the author just published.
      if (archive) history.replaceState(history.state, '', commentUrl(permalink, comment.id))
    }
    requestAnimationFrame(() => document.getElementById('comment-' + comment.id)?.focus())
  }

  function byline(comment: Reply, size: number) {
    const titleId = 'byline-' + comment.id
    return {
      titleId,
      author: {login: comment.author.login, url: profileUrl(comment.author)},
      avatar: <Avatar id={comment.author.id} src={comment.author.avatarUrl} size={size} />,
      timestamp: (
        <Link className={card.timeLink} href={commentUrl(permalink, comment.id)} muted inline title="Link to comment">
          <Timestamp time={comment.createdAt} />
        </Link>
      ),
      badge: comment.author.id === post.author.id ? 'Author' : undefined,
      edited: comment.editedAt ? {label: 'edited', title: new Date(comment.editedAt).toUTCString()} : undefined,
      actions: (moderator || viewer?.id === comment.author.id) && (
        <ActionMenu>
          <ActionMenu.Anchor>
            <IconButton
              aria-label="Comment options"
              aria-describedby={titleId}
              icon={KebabHorizontalIcon}
              size="small"
              variant="invisible"
              disabled={blocked}
            />
          </ActionMenu.Anchor>
          <ActionMenu.Overlay align="end" width="auto">
            <ActionList>
              <ActionList.Item variant="danger" onSelect={() => remove(comment.id)}>
                <ActionList.LeadingVisual>
                  <TrashIcon />
                </ActionList.LeadingVisual>
                Delete comment
              </ActionList.Item>
            </ActionList>
          </ActionMenu.Overlay>
        </ActionMenu>
      ),
    }
  }

  function replyEditor(comment: Reply) {
    return (
      <Composer
        kind="reply"
        login={comment.author.login}
        url={url}
        onCancel={close}
        onSubmit={({body}) => addComment(body, comment.id)}
      />
    )
  }

  function entry(comment: Reply, reply: boolean, count = 0) {
    const parent = comment.parent
    const active = editor?.id === comment.id ? editor.kind : null
    return (
      <>
        <div className={reply ? card.replyBody : card.commentBody}>
          {parent && (
            <a
              className={styles.parent}
              href={comments.some(c => c.id === parent.id) ? '#comment-' + parent.id : commentUrl(permalink, parent.id)}
            >
              <ReplyIcon /> In reply to @{parent.author.login}
            </a>
          )}
          {active === 'edit' ? (
            <Composer
              kind="comment"
              url={url}
              original={comment}
              onCancel={close}
              onSubmit={({body}) => editComment(comment, body)}
            />
          ) : (
            <Markdown text={comment.body} />
          )}
        </div>
        <footer className={reply ? card.replyFooter : card.commentFooter}>
          <div className={styles.commentActions}>
            <ForumReactions
              post={post}
              comment={comment}
              session={session}
              onChange={value =>
                setThread(current => ({
                  ...current,
                  comments: current.comments.map(c => (c.id === comment.id ? {...c, ...value} : c)),
                }))
              }
            />
            {reply && viewer && !post.locked && (
              <Button
                size="small"
                variant="invisible"
                leadingVisual={ReplyIcon}
                disabled={blocked}
                onClick={e => open(e, 'reply', comment.id)}
              >
                Reply
              </Button>
            )}
            {viewer?.id === comment.author.id && !post.locked && (
              <Button size="small" variant="invisible" disabled={blocked} onClick={e => open(e, 'edit', comment.id)}>
                Edit comment
              </Button>
            )}
          </div>
          {count > 0 && (
            <span className={card.replyCount}>
              {count} {count === 1 ? 'reply' : 'replies'}
            </span>
          )}
        </footer>
        {reply && active === 'reply' && replyEditor(comment)}
      </>
    )
  }

  return (
    <main className={styles.page}>
      <Metadata title={post.title} canonical={pageUrl.href} description={post.excerpt} thread={thread} />
      <Back />
      <article className={styles.post}>
        <h1>{post.title}</h1>
        <div className={styles.actions}>
          <Author author={post.author} createdAt={post.createdAt} editedAt={post.editedAt} locked={post.locked} />
          <BylineFollow author={post.author} following={following} viewer={viewer} />
          {post.topic && <Topic name={post.topic} />}
          {viewer && <BookmarkButton entry={post} />}
        </div>
        {editor?.id === post.id ? (
          <Composer kind="post" url={url} original={post} onCancel={close} onSubmit={editPost} />
        ) : (
          <Markdown text={post.body} />
        )}
        <div className={styles.actions}>
          <ForumReactions
            post={post}
            session={session}
            onChange={value => setThread(current => ({...current, post: {...current.post, ...value}}))}
          />
          {!post.locked && viewer?.id === post.author.id && (
            <Button size="small" leadingVisual={PencilIcon} disabled={blocked} onClick={e => open(e, 'edit', post.id)}>
              Edit post
            </Button>
          )}
          {moderator && (
            <Button
              size="small"
              leadingVisual={post.locked ? UnlockIcon : LockIcon}
              disabled={blocked}
              onClick={toggleLock}
            >
              {post.locked ? 'Unlock' : 'Lock'} discussion
            </Button>
          )}
          {(moderator || viewer?.id === post.author.id) && (
            <Button size="small" leadingVisual={TrashIcon} disabled={blocked} onClick={() => remove()}>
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
        {conversation(comments).map(({root, replies}) => {
          const replying = editor?.id === root.id && editor.kind === 'reply'
          return (
            <CommentFrame key={root.id} id={'comment-' + root.id} authored={viewer?.id === root.author.id}>
              <CommentHeader {...byline(root, 32)} />
              {entry(root, false, replies.length)}
              {replies.length > 0 && (
                <div className={card.replies}>
                  <ReplyTimeline>
                    {replies.map(reply => (
                      <ReplyItem
                        key={reply.id}
                        id={'comment-' + reply.id}
                        authored={viewer?.id === reply.author.id}
                        {...byline(reply, 30)}
                      >
                        {entry(reply, true)}
                      </ReplyItem>
                    ))}
                  </ReplyTimeline>
                </div>
              )}
              {viewer && !post.locked && (
                <div className={card.replyArea}>
                  <ReplyPrompt hidden={replying} disabled={blocked} onClick={e => open(e, 'reply', root.id)}>
                    Write a reply
                  </ReplyPrompt>
                  {replying && replyEditor(root)}
                </div>
              )}
            </CommentFrame>
          )
        })}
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
          <Composer kind="comment" url={url} onSubmit={({body}) => addComment(body)} />
        ) : (
          <div className={styles.notice}>
            <SignIn demo={session.demo} post={post.id} /> to join the conversation.
          </div>
        )}
      </section>
    </main>
  )
}
