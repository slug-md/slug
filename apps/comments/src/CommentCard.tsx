import {Activity, useRef, useState} from 'react'
import {Avatar, Button, Label, Link, RelativeTime, Timeline} from '@primer/react'
import clsx from 'clsx'
import type {Comment, Entry, Page, SubjectUpdate} from './types'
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

const ASSOCIATION_LABELS: Record<string, string> = {
  OWNER: 'Author',
  MEMBER: 'Member',
  COLLABORATOR: 'Collaborator',
  CONTRIBUTOR: 'Contributor',
  FIRST_TIME_CONTRIBUTOR: 'First-time contributor',
  FIRST_TIMER: 'First timer',
}

function associationLabel(association?: string): string | null {
  return association ? (ASSOCIATION_LABELS[association] ?? null) : null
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
  if (entry.url) {
    return (
      <Link className={styles.timeLink} href={entry.url} muted inline target="_blank" rel="noreferrer">
        <RelativeTime datetime={entry.createdAt} />
      </Link>
    )
  }
  return (
    <span className={styles.timeMuted}>
      <RelativeTime datetime={entry.createdAt} />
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
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyMounted, setReplyMounted] = useState(false)
  const replyTriggerRef = useRef<HTMLButtonElement>(null)
  const [moreReplies, setMoreReplies] = useState<Page<Entry> | null>(null)
  const [loadingReplies, setLoadingReplies] = useState(false)
  const [replyLoadError, setReplyLoadError] = useState('')

  const page = moreReplies ?? comment.replies
  const author = resolveAuthor(comment)
  const badge = associationLabel(comment.authorAssociation)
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
    <div className={styles.comment}>
      <article
        className={styles.commentArticle}
        data-viewer-authored={!isDeleted && isViewerEntry(comment, viewerLogin) ? 'true' : undefined}
      >
        {isDeleted ? (
          <p className={clsx(styles.commentBody, styles.deleted)}>This comment was deleted.</p>
        ) : (
          <>
            <header className={styles.commentHeader}>
              <h2 className={styles.commentTitle}>
                <span className={styles.titleMeta}>
                  <a
                    className={styles.avatarLink}
                    href={author.url}
                    target="_blank"
                    rel="noreferrer"
                    tabIndex={-1}
                    aria-hidden="true"
                  >
                    <Avatar src={author.avatarUrl} alt="" size={32} />
                  </a>
                  <a className={styles.authorLink} href={author.url} target="_blank" rel="noreferrer">
                    <span>{author.login}</span>
                  </a>
                  <EntryTimestamp entry={comment} />
                  {!comment.isMinimized && comment.lastEditedAt && (
                    <span className={styles.edited} title={`Edited ${comment.lastEditedAt}`}>
                      • edited
                    </span>
                  )}
                  {badge && <Label className={styles.authorLabel}>{badge}</Label>}
                </span>
              </h2>
            </header>

            {comment.isMinimized ? (
              <p className={clsx(styles.commentBody, styles.minimized)}>This comment has been minimized on GitHub.</p>
            ) : (
              <SafeHtml className={clsx(styles.commentBody, 'markdown-body')} html={comment.bodyHTML} />
            )}

            <footer className={styles.commentFooter}>
              <Reactions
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
              {replyCount > 0 && (
                <span className={styles.replyCount}>{replyCount === 1 ? '1 reply' : `${replyCount} replies`}</span>
              )}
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
                  {loadingReplies
                    ? 'Loading replies...'
                    : hiddenRepliesCount === 1
                      ? 'Show 1 previous reply'
                      : `Show ${hiddenRepliesCount} previous replies`}
                </Button>
              </div>
            )}

            {page.nodes.length > 0 && (
              <Timeline clipSidebar="start">
                {page.nodes.map(reply => {
                  if (reply.deletedAt) {
                    return (
                      <Timeline.Item className={styles.reply} key={reply.id}>
                        <Timeline.Body>
                          <p className={styles.deleted}>This reply was deleted.</p>
                        </Timeline.Body>
                      </Timeline.Item>
                    )
                  }
                  const replyAuthor = resolveAuthor(reply)
                  const replyBadge = associationLabel(reply.authorAssociation)
                  return (
                    <Timeline.Item
                      className={styles.reply}
                      key={reply.id}
                      data-viewer-authored={isViewerEntry(reply, viewerLogin) ? 'true' : undefined}
                    >
                      <Timeline.Badge>
                        <a
                          className={styles.avatarLink}
                          href={replyAuthor.url}
                          target="_blank"
                          rel="noreferrer"
                          tabIndex={-1}
                          aria-hidden="true"
                        >
                          <Avatar src={replyAuthor.avatarUrl} alt="" size={30} />
                        </a>
                      </Timeline.Badge>
                      <Timeline.Body>
                        <h3 className={styles.replyTitle}>
                          <span className={styles.titleMeta}>
                            <a className={styles.authorLink} href={replyAuthor.url} target="_blank" rel="noreferrer">
                              <span>{replyAuthor.login}</span>
                            </a>
                            <EntryTimestamp entry={reply} />
                            {!reply.isMinimized && reply.lastEditedAt && (
                              <span className={styles.edited} title={`Edited ${reply.lastEditedAt}`}>
                                • edited
                              </span>
                            )}
                            {replyBadge && <Label className={styles.authorLabel}>{replyBadge}</Label>}
                          </span>
                        </h3>
                        {reply.isMinimized ? (
                          <p className={styles.minimized}>This comment has been minimized on GitHub.</p>
                        ) : (
                          <SafeHtml className={clsx(styles.replyBody, 'markdown-body')} html={reply.bodyHTML} />
                        )}
                        <footer className={styles.replyFooter}>
                          <Reactions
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
                      </Timeline.Body>
                    </Timeline.Item>
                  )
                })}
              </Timeline>
            )}

            {hasLaterReplies && (
              <div className={styles.moreReplies}>
                <Button
                  size="small"
                  variant="invisible"
                  disabled={loadingReplies}
                  onClick={() => void loadMoreReplies()}
                >
                  {loadingReplies ? 'Loading replies...' : 'Load more replies'}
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
              <button
                ref={replyTriggerRef}
                type="button"
                className={styles.replyPromptButton}
                onClick={() => {
                  setReplyMounted(true)
                  setReplyOpen(true)
                }}
              >
                Write a reply
              </button>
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
      </article>
    </div>
  )
}
