import '@github/relative-time-element'
import {createMemo, createSignal, For, Show} from 'solid-js'
import {dynamic} from '@solidjs/web'
import clsx from 'clsx'
import type {Comment, Entry, Page, SubjectUpdate} from './types'
import {useCommentLanguage, useCommentMessages} from './i18n'
import {Button} from './Button'
import {SafeHtml} from './SafeHtml'
import {Composer} from './Composer'
import {Reactions} from './Reactions'
import {request, type Payload} from './api'
import styles from './CommentCard.module.css'

const GHOST_USER = {
  login: 'ghost',
  avatarUrl: 'https://avatars.githubusercontent.com/u/10137?s=64&v=4',
  url: 'https://github.com/ghost',
}

function isViewerEntry(entry: Entry, viewerLogin?: string | null): boolean {
  if (!viewerLogin || entry.deletedAt) return false
  return Boolean(entry.viewerDidAuthor) || entry.author?.login === viewerLogin
}

function resolveAuthor(entry: Entry) {
  if (!entry.author) return GHOST_USER
  return {
    login: entry.author.login,
    avatarUrl: entry.author.avatarUrl,
    url: entry.author.url ?? `https://github.com/${encodeURIComponent(entry.author.login)}`,
  }
}

type Author = ReturnType<typeof resolveAuthor>

function Avatar(props: {author: Author; reply?: boolean}) {
  const size = () => (props.reply ? 30 : 32)
  return (
    <a
      class={props.reply ? styles.replyAvatar : styles.avatarLink}
      href={props.author.url}
      target="_blank"
      rel="noreferrer"
      tabindex={-1}
      aria-hidden="true"
    >
      <img class={styles.avatar} src={props.author.avatarUrl} alt="" width={size()} height={size()} />
    </a>
  )
}

function EntryMeta(props: {author: Author; entry: Entry}) {
  const messages = useCommentMessages()
  const language = useCommentLanguage()
  const badge = createMemo(() => {
    const association = props.entry.authorAssociation
    const labels = messages().badges
    return association && Object.hasOwn(labels, association) ? labels[association as keyof typeof labels] : null
  })

  return (
    <>
      <a class={styles.authorLink} href={props.author.url} target="_blank" rel="noreferrer">
        {props.author.login}
      </a>
      <Show
        when={props.entry.url}
        fallback={
          <span class={styles.timeMuted}>
            <relative-time lang={language()} datetime={props.entry.createdAt} />
          </span>
        }
      >
        <a
          class={styles.timeLink}
          href={props.entry.url}
          target="_blank"
          rel="noreferrer"
          aria-label={new Date(props.entry.createdAt).toLocaleString(language())}
        >
          <relative-time lang={language()} datetime={props.entry.createdAt} />
        </a>
      </Show>
      <Show when={!props.entry.isMinimized && props.entry.lastEditedAt}>
        <span class={styles.edited} title={`${messages().edited} ${props.entry.lastEditedAt}`}>
          • {messages().edited}
        </span>
      </Show>
      <Show when={badge()}>
        <span class={styles.authorLabel}>{badge()}</span>
      </Show>
    </>
  )
}

interface CommentCardProps {
  comment: Comment
  inline?: boolean
  canWrite: boolean
  viewerLogin?: string | null
  query: string
  reload: () => Promise<void>
  onMutate: (data: Payload) => Promise<SubjectUpdate | undefined>
  onReplyAdded?: (parentId: string, reply: Entry) => void
  onError?: (message: string) => void
}

function Reply(props: Pick<CommentCardProps, 'inline' | 'canWrite' | 'viewerLogin' | 'onMutate'> & {entry: Entry}) {
  const messages = useCommentMessages()
  const Title = dynamic(() => (props.inline ? 'h4' : 'h3'))
  const author = createMemo(() => resolveAuthor(props.entry))
  return (
    <li class={styles.reply} data-viewer-authored={isViewerEntry(props.entry, props.viewerLogin) ? 'true' : undefined}>
      <Show when={!props.entry.deletedAt}>
        <Avatar author={author()} reply />
      </Show>
      <div class={styles.replyContent}>
        <Show when={!props.entry.deletedAt} fallback={<p class={styles.deleted}>{messages().deletedReply}</p>}>
          <Title class={styles.replyTitle}>
            <EntryMeta entry={props.entry} author={author()} />
          </Title>
          <Show when={!props.entry.isMinimized} fallback={<p class={styles.minimized}>{messages().minimized}</p>}>
            <SafeHtml class={styles.replyBody} html={props.entry.bodyHTML} />
          </Show>
          <footer class={styles.replyFooter}>
            <Reactions
              reactionGroups={props.entry.reactionGroups}
              canReact={props.canWrite}
              onToggleReaction={(content, add) =>
                props.onMutate({action: 'reaction', target: props.entry.id, content, add})
              }
            />
          </footer>
        </Show>
      </div>
    </li>
  )
}

export function CommentCard(props: CommentCardProps) {
  const Title = dynamic(() => (props.inline ? 'h3' : 'h2'))
  const messages = useCommentMessages()
  const [editor, setEditor] = createSignal<'closed' | 'open' | 'hidden'>('closed')
  let replyTrigger!: HTMLButtonElement
  const [moreReplies, setMoreReplies] = createSignal<Page<Entry> | null>(null)
  const [loadingReplies, setLoadingReplies] = createSignal(false)
  const [replyLoadError, setReplyLoadError] = createSignal('')
  const author = createMemo(() => resolveAuthor(props.comment))
  const page = () => moreReplies() ?? props.comment.replies
  const replyCount = () => page().totalCount ?? page().nodes.length
  const hasEarlierReplies = () => page().pageInfo.hasPreviousPage
  const hasLaterReplies = () => !hasEarlierReplies() && page().pageInfo.hasNextPage
  const hiddenRepliesCount = () => Math.max(1, replyCount() - page().nodes.length)

  async function loadReplies(direction: 'earlier' | 'later') {
    const earlier = direction === 'earlier'
    const cursor = earlier ? page().pageInfo.startCursor : page().pageInfo.endCursor
    if (loadingReplies() || (earlier && !cursor)) return
    setLoadingReplies(true)
    setReplyLoadError('')
    try {
      const params = new URLSearchParams(props.query)
      params.set('parent', props.comment.id)
      params.set(earlier ? 'replyBefore' : 'replyAfter', cursor ?? '')
      const result = await request<Page<Entry>>(params.toString())
      const current = page()
      const existingIds = new Set(current.nodes.map(n => n.id))
      const added = result.nodes.filter(n => !existingIds.has(n.id))
      const {hasPreviousPage, hasNextPage, startCursor, endCursor} = result.pageInfo
      setMoreReplies({
        totalCount: result.totalCount ?? current.totalCount,
        nodes: earlier ? [...added, ...current.nodes] : [...current.nodes, ...added],
        pageInfo: earlier
          ? {...current.pageInfo, hasPreviousPage, startCursor}
          : {...current.pageInfo, hasNextPage, endCursor},
      })
    } catch (e) {
      const msg = (e as Error).message
      setReplyLoadError(msg)
      props.onError?.(msg)
    } finally {
      setLoadingReplies(false)
    }
  }

  async function mutateReply(data: Payload) {
    const updated = await props.onMutate(data)
    if (updated) {
      setMoreReplies(
        prev =>
          prev && {
            ...prev,
            nodes: prev.nodes.map(n => (n.id === updated.id ? {...n, ...updated} : n)),
          },
      )
    }
    return updated
  }

  function closeEditor(state: 'closed' | 'hidden') {
    setEditor(state)
    requestAnimationFrame(() => replyTrigger.focus())
  }

  async function replyPosted(created?: Entry) {
    if (created && 'bodyHTML' in created) {
      setMoreReplies(prev => {
        if (!prev || prev.nodes.some(n => n.id === created.id)) return prev
        return {
          ...prev,
          totalCount: (prev.totalCount ?? prev.nodes.length) + 1,
          nodes: [...prev.nodes, created],
        }
      })
      props.onReplyAdded?.(props.comment.id, created)
    } else {
      await props.reload()
      setMoreReplies(null)
    }
    closeEditor('closed')
  }

  return (
    <div class={styles.comment}>
      <article
        class={styles.commentArticle}
        data-viewer-authored={isViewerEntry(props.comment, props.viewerLogin) ? 'true' : undefined}
      >
        <Show
          when={!props.comment.deletedAt}
          fallback={<p class={clsx(styles.commentBody, styles.deleted)}>{messages().deleted}</p>}
        >
          <header class={styles.commentHeader}>
            <Title class={styles.commentTitle}>
              <Avatar author={author()} />
              <EntryMeta entry={props.comment} author={author()} />
            </Title>
          </header>

          <Show
            when={!props.comment.isMinimized}
            fallback={<p class={clsx(styles.commentBody, styles.minimized)}>{messages().minimized}</p>}
          >
            <SafeHtml class={styles.commentBody} html={props.comment.bodyHTML} />
          </Show>

          <footer class={styles.commentFooter}>
            <Reactions
              upvoteCount={props.comment.upvoteCount ?? 0}
              viewerHasUpvoted={props.comment.viewerHasUpvoted ?? false}
              canUpvote={props.canWrite && (props.comment.viewerCanUpvote ?? true)}
              onToggleUpvote={add => props.onMutate({action: 'upvote', target: props.comment.id, add})}
              reactionGroups={props.comment.reactionGroups}
              canReact={props.canWrite}
              onToggleReaction={(content, add) =>
                props.onMutate({action: 'reaction', target: props.comment.id, content, add})
              }
            />
            <Show when={replyCount() > 0}>
              <span class={styles.replyCount}>{messages().replies(replyCount())}</span>
            </Show>
          </footer>
        </Show>

        <Show when={page().nodes.length || hasEarlierReplies() || hasLaterReplies() || replyLoadError()}>
          <div class={styles.replies}>
            <Show when={hasEarlierReplies()}>
              <div class={styles.moreReplies}>
                <Button
                  size="small"
                  variant="invisible"
                  disabled={loadingReplies()}
                  onClick={() => void loadReplies('earlier')}
                >
                  {loadingReplies() ? messages().loadingReplies : messages().previous(hiddenRepliesCount())}
                </Button>
              </div>
            </Show>

            <ol class={styles.timeline}>
              <For each={page().nodes} keyed={reply => reply.id}>
                {reply => (
                  <Reply
                    entry={reply()}
                    inline={props.inline}
                    viewerLogin={props.viewerLogin}
                    canWrite={props.canWrite}
                    onMutate={mutateReply}
                  />
                )}
              </For>
            </ol>

            <Show when={hasLaterReplies()}>
              <div class={styles.moreReplies}>
                <Button
                  size="small"
                  variant="invisible"
                  disabled={loadingReplies()}
                  onClick={() => void loadReplies('later')}
                >
                  {loadingReplies() ? messages().loadingReplies : messages().moreReplies}
                </Button>
              </div>
            </Show>
            <Show when={replyLoadError()}>
              <p class={styles.errorText} role="alert">
                {replyLoadError()}
              </p>
            </Show>
          </div>
        </Show>

        <Show when={props.canWrite && !props.comment.deletedAt}>
          <div class={styles.replyArea}>
            <Show when={editor() !== 'open'}>
              <button
                ref={element => {
                  replyTrigger = element
                }}
                type="button"
                class={styles.replyPromptButton}
                onClick={() => setEditor('open')}
              >
                {messages().writeReply}
              </button>
            </Show>
            {/* Keep a cancelled draft and the textarea selection until the reply is posted. */}
            <Show when={editor() !== 'closed'}>
              <div hidden={editor() !== 'open'}>
                <Composer
                  query={props.query}
                  target={props.comment.id}
                  active={editor() === 'open'}
                  onError={props.onError}
                  onCancel={() => closeEditor('hidden')}
                  onPosted={replyPosted}
                />
              </div>
            </Show>
          </div>
        </Show>
      </article>
    </div>
  )
}
