import {CommentLanguage, useCommentMessages} from './i18n'
import {Activity, useContext, useRef, useState} from 'react'
import {Avatar, Button, Link, RelativeTime, Timeline} from '@primer/react'
import clsx from 'clsx'
import type {Comment, Entry, Page, SubjectUpdate} from './types'
import {SafeHtml} from './SafeHtml'
import {Composer} from './Composer'
import {Reactions} from '@slug/comment-ui/Reactions'
import {request, type Payload} from './api'
import {
  CommentFrame,
  CommentHeader,
  ReplyItem,
  ReplyPrompt,
  ReplyTimeline,
  commentStyles as styles,
} from '@slug/comment-ui/CommentCard'

const GHOST_USER = {
  login: 'ghost',
  avatarUrl: 'https://avatars.githubusercontent.com/u/10137?s=64&v=4',
  url: 'https://github.com/ghost',
}

function isViewerEntry(entry: Entry, viewerLogin?: string | null): boolean {
  if (!viewerLogin) return false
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

function EntryTimestamp({entry}: {entry: Entry}) {
  const language = useContext(CommentLanguage)
  if (entry.url) {
    return (
      <Link className={styles.timeLink} href={entry.url} muted inline target="_blank" rel="noreferrer">
        <RelativeTime key={language} lang={language} datetime={entry.createdAt} />
      </Link>
    )
  }
  return (
    <span className={styles.timeMuted}>
      <RelativeTime key={language} lang={language} datetime={entry.createdAt} />
    </span>
  )
}

export function CommentCard({
  comment,
  canWrite,
  viewerLogin,
  query,
  reload,
  onMutate,
  onReplyAdded,
  onError,
}: {
  comment: Comment
  canWrite: boolean
  viewerLogin?: string | null
  query: string
  reload: () => Promise<void>
  onMutate: (data: Payload) => Promise<SubjectUpdate | undefined>
  onReplyAdded?: (parentId: string, reply: Entry) => void
  onError?: (message: string) => void
}) {
  const messages = useCommentMessages()
  function associationLabel(association?: string) {
    const labels = messages.badges
    return association && Object.hasOwn(labels, association) ? labels[association as keyof typeof labels] : null
  }
  function byline(entry: Entry, size: 30 | 32) {
    const author = resolveAuthor(entry)
    return {
      author,
      external: true,
      avatar: <Avatar src={author.avatarUrl} alt="" size={size} />,
      timestamp: <EntryTimestamp entry={entry} />,
      badge: associationLabel(entry.authorAssociation),
      edited:
        !entry.isMinimized && entry.lastEditedAt
          ? {label: messages.edited, title: messages.edited + ' ' + entry.lastEditedAt}
          : undefined,
    }
  }
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyMounted, setReplyMounted] = useState(false)
  const replyTriggerRef = useRef<HTMLButtonElement>(null)
  const [moreReplies, setMoreReplies] = useState<Page<Entry> | null>(null)
  const [loadingReplies, setLoadingReplies] = useState(false)
  const [replyLoadError, setReplyLoadError] = useState('')

  const page = moreReplies ?? comment.replies
  const isDeleted = Boolean(comment.deletedAt)
  const canUpvoteComment = canWrite && (comment.viewerCanUpvote ?? true)
  const replyCount = page.totalCount ?? page.nodes.length
  const hasEarlierReplies = Boolean(page.pageInfo.hasPreviousPage)
  const hasLaterReplies = !hasEarlierReplies && Boolean(page.pageInfo.hasNextPage)
  const hiddenRepliesCount = Math.max(1, (page.totalCount ?? page.nodes.length + 1) - page.nodes.length)

  async function loadEarlierReplies() {
    if (loadingReplies || !page.pageInfo.startCursor) return
    setLoadingReplies(true)
    setReplyLoadError('')
    try {
      const params = new URLSearchParams(query)
      params.set('parent', comment.id)
      params.set('replyBefore', page.pageInfo.startCursor)
      const result = await request<Page<Entry>>(params.toString())
      const existingIds = new Set(page.nodes.map(n => n.id))
      const older = result.nodes.filter(n => !existingIds.has(n.id))
      setMoreReplies({
        totalCount: result.totalCount ?? page.totalCount,
        nodes: [...older, ...page.nodes],
        pageInfo: {
          ...page.pageInfo,
          hasPreviousPage: result.pageInfo.hasPreviousPage,
          startCursor: result.pageInfo.startCursor,
        },
      })
    } catch (e) {
      const msg = (e as Error).message
      setReplyLoadError(msg)
      onError?.(msg)
    } finally {
      setLoadingReplies(false)
    }
  }

  async function loadMoreReplies() {
    if (loadingReplies) return
    setLoadingReplies(true)
    setReplyLoadError('')
    try {
      const params = new URLSearchParams(query)
      params.set('parent', comment.id)
      params.set('replyAfter', page.pageInfo.endCursor ?? '')
      const result = await request<Page<Entry>>(params.toString())
      const existingIds = new Set(page.nodes.map(n => n.id))
      const newer = result.nodes.filter(n => !existingIds.has(n.id))
      setMoreReplies({
        totalCount: result.totalCount ?? page.totalCount,
        nodes: [...page.nodes, ...newer],
        pageInfo: {
          ...page.pageInfo,
          hasNextPage: result.pageInfo.hasNextPage,
          endCursor: result.pageInfo.endCursor,
        },
      })
    } catch (e) {
      const msg = (e as Error).message
      setReplyLoadError(msg)
      onError?.(msg)
    } finally {
      setLoadingReplies(false)
    }
  }

  return (
    <CommentFrame authored={!isDeleted && isViewerEntry(comment, viewerLogin)}>
      {isDeleted ? (
        <p className={clsx(styles.commentBody, styles.deleted)}>{messages.deleted}</p>
      ) : (
        <>
          <CommentHeader {...byline(comment, 32)} />
          {comment.isMinimized ? (
            <p className={clsx(styles.commentBody, styles.minimized)}>{messages.minimized}</p>
          ) : (
            <SafeHtml className={clsx(styles.commentBody, 'markdown-body')} html={comment.bodyHTML} />
          )}

          <footer className={styles.commentFooter}>
            <Reactions
              messages={messages}
              upvoteCount={comment.upvoteCount ?? 0}
              viewerHasUpvoted={comment.viewerHasUpvoted ?? false}
              canUpvote={canUpvoteComment}
              onToggleUpvote={async nextUpvoted => {
                await onMutate({action: 'upvote', target: comment.id, add: nextUpvoted})
              }}
              reactionGroups={comment.reactionGroups}
              canReact={canWrite}
              onToggleReaction={async (content, nextReacted) => {
                await onMutate({action: 'reaction', target: comment.id, content, add: nextReacted})
              }}
            />
            {replyCount > 0 && <span className={styles.replyCount}>{messages.replies(replyCount)}</span>}
          </footer>
        </>
      )}

      {(page.nodes.length > 0 || hasEarlierReplies || hasLaterReplies || replyLoadError) && (
        <div className={styles.replies}>
          {hasEarlierReplies && (
            <div className={styles.moreReplies}>
              <Button
                size="small"
                variant="invisible"
                disabled={loadingReplies}
                onClick={() => void loadEarlierReplies()}
              >
                {loadingReplies ? messages.loadingReplies : messages.previous(hiddenRepliesCount)}
              </Button>
            </div>
          )}

          {page.nodes.length > 0 && (
            <ReplyTimeline>
              {page.nodes.map(reply => {
                if (reply.deletedAt) {
                  return (
                    <Timeline.Item className={styles.reply} key={reply.id}>
                      <Timeline.Body>
                        <p className={styles.deleted}>{messages.deletedReply}</p>
                      </Timeline.Body>
                    </Timeline.Item>
                  )
                }
                return (
                  <ReplyItem key={reply.id} authored={isViewerEntry(reply, viewerLogin)} {...byline(reply, 30)}>
                    {reply.isMinimized ? (
                      <p className={styles.minimized}>{messages.minimized}</p>
                    ) : (
                      <SafeHtml className={clsx(styles.replyBody, 'markdown-body')} html={reply.bodyHTML} />
                    )}
                    <footer className={styles.replyFooter}>
                      <Reactions
                        messages={messages}
                        reactionGroups={reply.reactionGroups}
                        canReact={canWrite}
                        onToggleReaction={async (content, nextReacted) => {
                          const updated = await onMutate({
                            action: 'reaction',
                            target: reply.id,
                            content,
                            add: nextReacted,
                          })
                          if (updated) {
                            setMoreReplies(prev =>
                              prev
                                ? {
                                    ...prev,
                                    nodes: prev.nodes.map(n => (n.id === updated.id ? {...n, ...updated} : n)),
                                  }
                                : null,
                            )
                          }
                        }}
                      />
                    </footer>
                  </ReplyItem>
                )
              })}
            </ReplyTimeline>
          )}

          {hasLaterReplies && (
            <div className={styles.moreReplies}>
              <Button size="small" variant="invisible" disabled={loadingReplies} onClick={() => void loadMoreReplies()}>
                {loadingReplies ? messages.loadingReplies : messages.moreReplies}
              </Button>
            </div>
          )}

          {replyLoadError && (
            <p className={styles.errorText} role="alert">
              {replyLoadError}
            </p>
          )}
        </div>
      )}

      {canWrite && !isDeleted && (
        <div className={styles.replyArea}>
          {!replyOpen && (
            <ReplyPrompt
              ref={replyTriggerRef}
              onClick={() => {
                setReplyMounted(true)
                setReplyOpen(true)
              }}
            >
              {messages.writeReply}
            </ReplyPrompt>
          )}
          {replyMounted && (
            <Activity mode={replyOpen ? 'visible' : 'hidden'}>
              <Composer
                query={query}
                target={comment.id}
                onError={onError}
                onCancel={() => {
                  setReplyOpen(false)
                  requestAnimationFrame(() => replyTriggerRef.current?.focus())
                }}
                onPosted={async created => {
                  if (created && 'bodyHTML' in created) {
                    setMoreReplies(prev => {
                      if (!prev) return prev
                      if (prev.nodes.some(n => n.id === created.id)) return prev
                      return {
                        ...prev,
                        totalCount: (prev.totalCount ?? prev.nodes.length) + 1,
                        nodes: [...prev.nodes, created],
                      }
                    })
                    onReplyAdded?.(comment.id, created)
                    setReplyOpen(false)
                    setReplyMounted(false)
                    requestAnimationFrame(() => replyTriggerRef.current?.focus())
                    return
                  }
                  await reload()
                  setMoreReplies(null)
                  setReplyOpen(false)
                  setReplyMounted(false)
                  requestAnimationFrame(() => replyTriggerRef.current?.focus())
                }}
              />
            </Activity>
          )}
        </div>
      )}
    </CommentFrame>
  )
}
