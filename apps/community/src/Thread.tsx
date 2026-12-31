import {createMemo, createSignal, createStore, For} from 'solid-js'
import {Button, LinkButton} from './controls/Fields'
import {LockIcon, PencilIcon, ReplyIcon, TrashIcon, UnlockIcon} from './controls/Icons'
import {CommentHeader} from './controls/CommentCard'
import card from './controls/CommentCard.module.css'
import {endpoint, request, type Session} from './api'
import {commentUrl, postUrl} from './urls'
import type {Reply, Thread} from './model'
import {Author, Back, SignIn, Topic, useHydrated, usePageActive} from './shared'
import {ForumReactions} from './ForumReactions'
import {BylineFollow} from './FollowButton'
import {BookmarkButton} from './BookmarkButton'
import {Composer, type Draft} from './Composer'
import {Markdown} from './Markdown'
import {Metadata} from './Metadata'
import styles from './Community.module.css'

export function NewPost({session, topic}: {session: Session; topic: string}) {
  const pageActive = usePageActive()
  async function publish(draft: Draft) {
    const {id} = await request<{id: string}>('/api/posts', draft)
    if (pageActive()) location.replace(postUrl(id, draft.title))
  }
  return (
    <main class={styles.page}>
      <Back />
      <h1>New post</h1>
      {session.viewer ? (
        <Composer kind="post" url="/api/posts" onSubmit={publish} defaultTopic={topic} />
      ) : (
        <div class={styles.notice}>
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
  const pageActive = usePageActive()
  const ready = useHydrated()
  const [thread, setThread] = createStore(initial)
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [editor, setEditor] = createSignal<{kind: 'edit' | 'reply'; id: string} | null>(null)
  let opener: HTMLButtonElement | undefined
  const {post, next} = thread
  const groups = createMemo(() => conversation(thread.comments))
  const {viewer, moderator} = session
  const url = endpoint(post.id)
  const permalink = () => postUrl(post.id, post.title)
  const pageUrl = createMemo(() => {
    const page = new URL(canonical)
    page.pathname = permalink()
    return page.href
  })
  const blocked = () => !ready() || busy() || !!editor()
  function editing(id: string) {
    const active = editor()
    return active?.id === id ? active.kind : null
  }

  function open(event: {currentTarget: HTMLButtonElement}, kind: 'edit' | 'reply', id: string) {
    opener = event.currentTarget
    setEditor({kind, id})
  }

  function close() {
    const button = opener
    setEditor(null)
    requestAnimationFrame(() => {
      if (pageActive() && !editor()) button?.focus()
    })
  }

  async function perform(action: () => Promise<void>) {
    if (busy()) return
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
      setThread(current => {
        current.post.locked = !current.post.locked
      })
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
      if (!pageActive()) return
      if (!commentId) return location.replace('/')
      if (new URLSearchParams(location.search).get('comment') === commentId)
        return location.replace(permalink() + '#comments')
      setThread(current => {
        current.post.commentCount--
        current.comments = current.comments.filter(c => c.id !== commentId)
        for (const reply of current.comments) {
          if (reply.parent?.id === commentId) {
            reply.parent = null
            reply.upvoteCount = 0
            reply.viewerHasUpvoted = false
          }
        }
      })
    })
  }

  async function editPost(draft: Draft) {
    const {editedAt} = await request<{editedAt: number}>(url, {action: 'edit', editedAt: post.editedAt, ...draft})
    if (!pageActive()) return
    setThread(current => {
      Object.assign(current.post, draft, {topic: draft.topic || null, excerpt: draft.body.slice(0, 240), editedAt})
    })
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
    if (!pageActive()) return
    updateComment(comment.id, {body, editedAt})
    close()
  }

  async function addComment(body: string, parentId?: string) {
    const comment = await request<Reply>(url, {action: 'comment', body, parentId})
    if (!pageActive()) return
    setThread(current => {
      current.post.commentCount++
      current.comments.push(comment)
    })
    if (parentId) {
      setEditor(null)
      // A fresh reply is newer than the archive cursor or focused comment.
      // Refreshing should return to the reply the author just published.
      if (archive) history.replaceState(history.state, '', commentUrl(permalink(), comment.id))
    }
    requestAnimationFrame(() => {
      if (pageActive()) document.getElementById('comment-' + comment.id)?.focus()
    })
  }

  function updateComment(id: string, changes: Partial<Reply>) {
    setThread(current => {
      const comment = current.comments.find(c => c.id === id)
      if (comment) Object.assign(comment, changes)
    })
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

  function Entry(props: {comment: Reply; reply: boolean; count?: number}) {
    const {comment, reply} = props
    const parent = comment.parent
    return (
      <>
        <CommentHeader
          comment={comment}
          reply={reply}
          permalink={permalink()}
          authorId={post.author.id}
          disabled={blocked()}
          onDelete={moderator || viewer?.id === comment.author.id ? () => remove(comment.id) : undefined}
        />
        <div class={reply ? card.replyBody : card.commentBody}>
          {parent && (
            <a
              class={styles.parent}
              href={
                thread.comments.some(c => c.id === parent.id)
                  ? '#comment-' + parent.id
                  : commentUrl(permalink(), parent.id)
              }
            >
              <ReplyIcon /> In reply to @{parent.author.login}
            </a>
          )}
          {editing(comment.id) === 'edit' ? (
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
        <footer class={reply ? card.replyFooter : card.commentFooter}>
          <div class={styles.commentActions}>
            <ForumReactions
              post={post}
              comment={comment}
              session={session}
              onChange={value => updateComment(comment.id, value)}
            />
            {reply && viewer && !post.locked && (
              <Button
                size="small"
                variant="invisible"
                leadingVisual={ReplyIcon}
                disabled={blocked()}
                onClick={e => open(e, 'reply', comment.id)}
              >
                Reply
              </Button>
            )}
            {viewer?.id === comment.author.id && !post.locked && (
              <Button size="small" variant="invisible" disabled={blocked()} onClick={e => open(e, 'edit', comment.id)}>
                Edit comment
              </Button>
            )}
          </div>
          {!!props.count && (
            <span class={card.replyCount}>
              {props.count} {props.count === 1 ? 'reply' : 'replies'}
            </span>
          )}
        </footer>
        {reply && editing(comment.id) === 'reply' && replyEditor(comment)}
      </>
    )
  }

  return (
    <main class={styles.page}>
      <Metadata title={post.title} canonical={pageUrl()} description={post.excerpt} thread={thread} />
      <Back />
      <article class={styles.post}>
        <h1>{post.title}</h1>
        <div class={styles.actions}>
          <Author author={post.author} createdAt={post.createdAt} editedAt={post.editedAt} locked={post.locked} />
          <BylineFollow author={post.author} following={following} viewer={viewer} />
          {post.topic && <Topic name={post.topic} />}
          {viewer && <BookmarkButton entry={post} />}
        </div>
        {editing(post.id) === 'edit' ? (
          <Composer kind="post" url={url} original={post} onCancel={close} onSubmit={editPost} />
        ) : (
          <Markdown text={post.body} />
        )}
        <div class={styles.actions}>
          <ForumReactions
            post={post}
            session={session}
            onChange={value =>
              setThread(current => {
                Object.assign(current.post, value)
              })
            }
          />
          {!post.locked && viewer?.id === post.author.id && (
            <Button
              size="small"
              leadingVisual={PencilIcon}
              disabled={blocked()}
              onClick={e => open(e, 'edit', post.id)}
            >
              Edit post
            </Button>
          )}
          {moderator && (
            <Button
              size="small"
              leadingVisual={post.locked ? UnlockIcon : LockIcon}
              disabled={blocked()}
              onClick={toggleLock}
            >
              {post.locked ? 'Unlock' : 'Lock'} discussion
            </Button>
          )}
          {(moderator || viewer?.id === post.author.id) && (
            <Button size="small" leadingVisual={TrashIcon} disabled={blocked()} onClick={() => remove()}>
              Delete post
            </Button>
          )}
        </div>
      </article>
      <section aria-labelledby="comments">
        <h2 id="comments" class={styles.count}>
          {post.commentCount} {post.commentCount === 1 ? 'comment' : 'comments'}
        </h2>
        {error() && <p role="alert">{error()}</p>}
        {next && (
          <LinkButton block href={permalink() + '?cursor=' + encodeURIComponent(next) + '#comments'}>
            Earlier comments
          </LinkButton>
        )}
        <For each={groups()} keyed={group => group.root.id}>
          {group => (
            <div class={card.comment}>
              <article
                class={card.commentArticle}
                id={'comment-' + group().root.id}
                tabindex={-1}
                data-viewer-authored={viewer?.id === group().root.author.id ? 'true' : undefined}
              >
                <Entry comment={group().root} reply={false} count={group().replies.length} />
                {group().replies.length > 0 && (
                  <ol class={card.replies}>
                    <For each={group().replies}>
                      {reply => (
                        <li
                          class={card.reply}
                          data-viewer-authored={viewer?.id === reply.author.id ? 'true' : undefined}
                        >
                          <div id={'comment-' + reply.id} tabindex={-1}>
                            <Entry comment={reply} reply />
                          </div>
                        </li>
                      )}
                    </For>
                  </ol>
                )}
                {viewer && !post.locked && (
                  <div class={card.replyArea}>
                    <button
                      type="button"
                      class={card.replyPromptButton}
                      hidden={editing(group().root.id) === 'reply'}
                      disabled={blocked()}
                      onClick={e => open(e, 'reply', group().root.id)}
                    >
                      Write a reply
                    </button>
                    {editing(group().root.id) === 'reply' && replyEditor(group().root)}
                  </div>
                )}
              </article>
            </div>
          )}
        </For>
        {archive ? (
          <LinkButton block href={permalink() + '#comments'}>
            Latest comments
          </LinkButton>
        ) : post.locked ? (
          <p class={styles.notice}>
            <LockIcon />
            This discussion is locked.
          </p>
        ) : viewer ? (
          <Composer kind="comment" url={url} onSubmit={({body}) => addComment(body)} />
        ) : (
          <div class={styles.notice}>
            <SignIn demo={session.demo} post={post.id} /> to join the conversation.
          </div>
        )}
      </section>
    </main>
  )
}
