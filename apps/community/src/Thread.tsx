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

export function NewPost(props: {session: Session; topic: string}) {
  const pageActive = usePageActive()
  async function publish(draft: Draft) {
    const {id} = await request<{id: string}>('/api/posts', draft)
    if (pageActive()) location.replace(postUrl(id, draft.title))
  }
  return (
    <main class={styles.page}>
      <Back />
      <h1>New post</h1>
      {props.session.viewer ? (
        <Composer kind="post" url="/api/posts" onSubmit={publish} defaultTopic={props.topic} />
      ) : (
        <div class={styles.notice}>
          <SignIn demo={props.session.demo} create topic={props.topic} /> to start a discussion.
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

export function DiscussionPage(props: Props) {
  const pageActive = usePageActive()
  const ready = useHydrated()
  // Each keyed page takes its own snapshot so writes survive until the next navigation.
  const [thread, setThread] = createStore(props.initial)
  const [error, setError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [editor, setEditor] = createSignal<{kind: 'edit' | 'reply'; id: string} | null>(null)
  let opener: HTMLButtonElement | undefined
  const groups = createMemo(() => conversation(thread.comments))
  const url = () => endpoint(thread.post.id)
  const permalink = () => postUrl(thread.post.id, thread.post.title)
  const pageUrl = createMemo(() => {
    const page = new URL(props.canonical)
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

  async function perform(
    change: {action: 'lock'; locked: boolean} | {action: 'delete'; commentId?: string},
    apply: () => void,
  ) {
    if (busy()) return
    setBusy(true)
    setError('')
    try {
      await request(url(), change)
      if (pageActive()) apply()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function toggleLock() {
    const locked = !thread.post.locked
    void perform({action: 'lock', locked}, () => {
      setThread(current => {
        current.post.locked = locked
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
    const commentsUrl = permalink() + '#comments'
    void perform({action: 'delete', commentId}, () => {
      if (!commentId) return location.replace('/')
      if (new URLSearchParams(location.search).get('comment') === commentId) return location.replace(commentsUrl)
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
    const {editedAt} = await request<{editedAt: number}>(url(), {
      action: 'edit',
      editedAt: thread.post.editedAt,
      ...draft,
    })
    if (!pageActive()) return
    setThread(current => {
      Object.assign(current.post, draft, {topic: draft.topic || null, excerpt: draft.body.slice(0, 240), editedAt})
    })
    // Keep other unsent drafts intact when the title changes the permalink.
    history.replaceState(history.state, '', postUrl(thread.post.id, draft.title) + location.search + location.hash)
    close()
  }

  async function editComment(comment: Reply, body: string) {
    const {editedAt} = await request<{editedAt: number}>(url(), {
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
    const comment = await request<Reply>(url(), {action: 'comment', body, parentId})
    if (!pageActive()) return
    setThread(current => {
      current.post.commentCount++
      current.comments.push(comment)
    })
    if (parentId) {
      setEditor(null)
      // A fresh reply is newer than the archive cursor or focused comment.
      // Refreshing should return to the reply the author just published.
      if (props.archive) history.replaceState(history.state, '', commentUrl(permalink(), comment.id))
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
        url={url()}
        onCancel={close}
        onSubmit={({body}) => addComment(body, comment.id)}
      />
    )
  }

  function Entry(entry: {comment: Reply; reply: boolean; count?: number}) {
    function parentHref(id: string) {
      return thread.comments.some(c => c.id === id) ? '#comment-' + id : commentUrl(permalink(), id)
    }
    return (
      <>
        <CommentHeader
          comment={entry.comment}
          reply={entry.reply}
          permalink={permalink()}
          authorId={thread.post.author.id}
          disabled={blocked()}
          onDelete={
            props.session.moderator || props.session.viewer?.id === entry.comment.author.id
              ? () => remove(entry.comment.id)
              : undefined
          }
        />
        <div class={entry.reply ? card.replyBody : card.commentBody}>
          {entry.comment.parent && (
            <a class={styles.parent} href={parentHref(entry.comment.parent.id)}>
              <ReplyIcon /> In reply to @{entry.comment.parent.author.login}
            </a>
          )}
          {editing(entry.comment.id) === 'edit' ? (
            <Composer
              kind="comment"
              url={url()}
              original={entry.comment}
              onCancel={close}
              onSubmit={({body}) => editComment(entry.comment, body)}
            />
          ) : (
            <Markdown text={entry.comment.body} />
          )}
        </div>
        <footer class={entry.reply ? card.replyFooter : card.commentFooter}>
          <div class={styles.commentActions}>
            <ForumReactions
              post={thread.post}
              comment={entry.comment}
              session={props.session}
              onChange={value => updateComment(entry.comment.id, value)}
            />
            {entry.reply && props.session.viewer && !thread.post.locked && (
              <Button
                size="small"
                variant="invisible"
                leadingVisual={ReplyIcon}
                disabled={blocked()}
                onClick={e => open(e, 'reply', entry.comment.id)}
              >
                Reply
              </Button>
            )}
            {props.session.viewer?.id === entry.comment.author.id && !thread.post.locked && (
              <Button
                size="small"
                variant="invisible"
                disabled={blocked()}
                onClick={e => open(e, 'edit', entry.comment.id)}
              >
                Edit comment
              </Button>
            )}
          </div>
          {!!entry.count && (
            <span class={card.replyCount}>
              {entry.count} {entry.count === 1 ? 'reply' : 'replies'}
            </span>
          )}
        </footer>
        {entry.reply && editing(entry.comment.id) === 'reply' && replyEditor(entry.comment)}
      </>
    )
  }

  return (
    <main class={styles.page}>
      <Metadata title={thread.post.title} canonical={pageUrl()} description={thread.post.excerpt} thread={thread} />
      <Back />
      <article class={styles.post}>
        <h1>{thread.post.title}</h1>
        <div class={styles.actions}>
          <Author
            author={thread.post.author}
            createdAt={thread.post.createdAt}
            editedAt={thread.post.editedAt}
            locked={thread.post.locked}
          />
          <BylineFollow author={thread.post.author} following={props.following} viewer={props.session.viewer} />
          {thread.post.topic && <Topic name={thread.post.topic} />}
          {props.session.viewer && <BookmarkButton entry={thread.post} />}
        </div>
        {editing(thread.post.id) === 'edit' ? (
          <Composer kind="post" url={url()} original={thread.post} onCancel={close} onSubmit={editPost} />
        ) : (
          <Markdown text={thread.post.body} />
        )}
        <div class={styles.actions}>
          <ForumReactions
            post={thread.post}
            session={props.session}
            onChange={value =>
              setThread(current => {
                Object.assign(current.post, value)
              })
            }
          />
          {!thread.post.locked && props.session.viewer?.id === thread.post.author.id && (
            <Button
              size="small"
              leadingVisual={PencilIcon}
              disabled={blocked()}
              onClick={e => open(e, 'edit', thread.post.id)}
            >
              Edit post
            </Button>
          )}
          {props.session.moderator && (
            <Button
              size="small"
              leadingVisual={thread.post.locked ? UnlockIcon : LockIcon}
              disabled={blocked()}
              onClick={toggleLock}
            >
              {thread.post.locked ? 'Unlock' : 'Lock'} discussion
            </Button>
          )}
          {(props.session.moderator || props.session.viewer?.id === thread.post.author.id) && (
            <Button size="small" leadingVisual={TrashIcon} disabled={blocked()} onClick={() => remove()}>
              Delete post
            </Button>
          )}
        </div>
      </article>
      <section aria-labelledby="comments">
        <h2 id="comments" class={styles.count}>
          {thread.post.commentCount} {thread.post.commentCount === 1 ? 'comment' : 'comments'}
        </h2>
        {error() && <p role="alert">{error()}</p>}
        {thread.next && (
          <LinkButton block href={permalink() + '?cursor=' + encodeURIComponent(thread.next) + '#comments'}>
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
                data-viewer-authored={props.session.viewer?.id === group().root.author.id ? 'true' : undefined}
              >
                <Entry comment={group().root} reply={false} count={group().replies.length} />
                {group().replies.length > 0 && (
                  <ol class={card.replies}>
                    <For each={group().replies}>
                      {reply => (
                        <li
                          class={card.reply}
                          data-viewer-authored={props.session.viewer?.id === reply.author.id ? 'true' : undefined}
                        >
                          <div id={'comment-' + reply.id} tabindex={-1}>
                            <Entry comment={reply} reply />
                          </div>
                        </li>
                      )}
                    </For>
                  </ol>
                )}
                {props.session.viewer && !thread.post.locked && (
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
        {props.archive ? (
          <LinkButton block href={permalink() + '#comments'}>
            Latest comments
          </LinkButton>
        ) : thread.post.locked ? (
          <p class={styles.notice}>
            <LockIcon />
            This discussion is locked.
          </p>
        ) : props.session.viewer ? (
          <Composer kind="comment" url={url()} onSubmit={({body}) => addComment(body)} />
        ) : (
          <div class={styles.notice}>
            <SignIn demo={props.session.demo} post={thread.post.id} /> to join the conversation.
          </div>
        )}
      </section>
    </main>
  )
}
