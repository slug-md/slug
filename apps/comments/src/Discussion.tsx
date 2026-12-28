'use client'
import {useCallback, useEffect, useState} from 'react'
import {Button, SegmentedControl} from '@primer/react'
import type {CommentInputPosition} from '@slug/contract'
import {Composer} from './Composer'
import {CommentCard} from './CommentCard'
import {LoadMore} from './LoadMore'
import {Reactions} from '@slug/comment-ui/Reactions'
import {signInInTab} from './embedLogin'
import {CommentLanguage, commentMessages, localizedQuery} from './i18n'
import {useEmbed} from './useEmbed'
import {request, type Payload} from './api'
import type {Comment, Entry, PageInfo, ThreadView, SubjectUpdate} from './types'
import styles from './Discussion.module.css'

type CommentOrder = 'OLDEST' | 'NEWEST'

const COMMENT_PAGE_SIZE = 15
const EMPTY_PAGE_INFO: PageInfo = {hasNextPage: false, endCursor: null}

function updateCommentSubject(comment: Comment, subject: SubjectUpdate): Comment {
  if (comment.id === subject.id) return {...comment, ...subject}
  if (!comment.replies.nodes.some(reply => reply.id === subject.id)) return comment
  return {
    ...comment,
    replies: {
      ...comment.replies,
      nodes: comment.replies.nodes.map(reply => (reply.id === subject.id ? {...reply, ...subject} : reply)),
    },
  }
}

function appendReplyToComment(comment: Comment, parentId: string, reply: Entry): Comment {
  if (comment.id !== parentId) return comment
  if (comment.replies.nodes.some(n => n.id === reply.id)) return comment
  return {
    ...comment,
    replies: {
      ...comment.replies,
      totalCount: (comment.replies.totalCount ?? comment.replies.nodes.length) + 1,
      nodes: [...comment.replies.nodes, reply],
    },
  }
}

function mergeCommentsById(existing: Comment[], incoming: Comment[]): Comment[] {
  if (incoming.length === 0) return existing
  const byId = new Map(incoming.map(c => [c.id, c]))
  return existing.map(c => {
    const fresh = byId.get(c.id)
    if (!fresh) return c
    return {
      ...fresh,
      replies: c.replies.nodes.length > fresh.replies.nodes.length ? c.replies : fresh.replies,
    }
  })
}

export function Discussion() {
  const embed = useEmbed()
  const {language} = embed
  useEffect(() => {
    document.documentElement.lang = language
    document.title = commentMessages[language].title + ' · Slug'
  }, [language])
  return (
    <CommentLanguage.Provider value={embed.language}>
      <Thread {...embed} />
    </CommentLanguage.Provider>
  )
}

interface InlineOptions {
  query: string
  loginUrl: string
}

// Community owns the surrounding document and authentication controls. Use the
// verified discussion identity, never the article route or its query string.
export function InlineDiscussion({query, loginUrl}: InlineOptions) {
  return <Thread key={query} inline={{query, loginUrl}} />
}

function Thread({
  language = 'en',
  metadata,
  postMetadata,
  postError,
  inline,
}: Partial<ReturnType<typeof useEmbed>> & {inline?: InlineOptions}) {
  const messages = commentMessages[language]
  const sourceQuery = inline?.query
  const Container = inline ? 'div' : 'main'
  const Heading = inline ? 'h2' : 'h1'
  const ComposerHeading = inline ? 'h3' : 'h2'
  const [view, setView] = useState<ThreadView | null>(null)
  const [query, setQuery] = useState('')
  const [threadSearch, setThreadSearch] = useState('')
  const [embed, setEmbed] = useState(false)
  const [inputPosition, setInputPosition] = useState<CommentInputPosition>('bottom')
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [orderBy, setOrderBy] = useState<CommentOrder>('OLDEST')
  const [frontComments, setFrontComments] = useState<Comment[]>([])
  const [frontPageInfo, setFrontPageInfo] = useState<PageInfo>(EMPTY_PAGE_INFO)
  const [backComments, setBackComments] = useState<Comment[]>([])
  const [backPageInfo, setBackPageInfo] = useState<PageInfo>(EMPTY_PAGE_INFO)
  const [gapClosed, setGapClosed] = useState(true)

  const applyView = useCallback((result: ThreadView, preserveExpanded: boolean) => {
    const page1 = result.thread?.comments
    const tailPage = result.thread?.tailComments
    const front = page1?.nodes ?? []
    const frontIds = new Set(front.map(c => c.id))
    const rawTail = tailPage?.nodes ?? []
    const back = rawTail.filter(c => !frontIds.has(c.id))
    const total = page1?.totalCount ?? front.length + back.length
    const closed =
      !page1?.pageInfo.hasNextPage ||
      (tailPage !== undefined &&
        (!tailPage.pageInfo.hasPreviousPage ||
          rawTail.some(c => frontIds.has(c.id)) ||
          front.length + back.length >= total))

    setView(result)
    setLoadError('')

    if (!preserveExpanded) {
      setFrontComments(front)
      setFrontPageInfo(page1?.pageInfo ?? EMPTY_PAGE_INFO)
      setBackComments(back)
      setBackPageInfo(tailPage?.pageInfo ?? EMPTY_PAGE_INFO)
      setGapClosed(closed)
      return
    }

    const allIncoming = [...front, ...back]
    setFrontComments(prevFront => {
      if (prevFront.length === 0) return front
      const merged = mergeCommentsById(prevFront, allIncoming)
      const knownIds = new Set(merged.map(c => c.id))
      const appended = closed ? back.filter(c => !knownIds.has(c.id)) : []
      return appended.length > 0 ? [...merged, ...appended] : merged
    })
    setBackComments(prevBack => {
      if (prevBack.length === 0) return back
      const merged = mergeCommentsById(prevBack, allIncoming)
      const knownIds = new Set(merged.map(c => c.id))
      const freshTail = (tailPage ?? page1)?.nodes ?? []
      const appended = freshTail.filter(c => !frontIds.has(c.id) && !knownIds.has(c.id))
      return appended.length > 0 ? [...merged, ...appended] : merged
    })
    if (closed) setGapClosed(true)
  }, [])

  const load = useCallback(
    async (q: string, preserveExpanded = false) => {
      const result = await request<ThreadView>(q)
      setQuery(q)
      applyView(result, preserveExpanded)
      return result
    },
    [applyView],
  )

  async function runAction(fn: () => Promise<void>) {
    setBusy(true)
    setActionError('')
    try {
      await fn()
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(sourceQuery ?? location.search)
    const embedded = sourceQuery === undefined && params.get('embed') === '1' && window.parent !== window
    const initialInputPos: CommentInputPosition = params.get('inputPosition') === 'top' ? 'top' : 'bottom'
    const initialOrder: CommentOrder = params.get('order')?.toLowerCase() === 'newest' ? 'NEWEST' : 'OLDEST'
    params.delete('embed')
    params.delete('lang')
    const fullSearch = params.toString()
    params.delete('inputPosition')
    params.delete('order')
    const q = params.toString()

    let active = true
    request<ThreadView>(q)
      .then(result => {
        if (active) {
          setQuery(q)
          setThreadSearch(fullSearch)
          setEmbed(embedded)
          setInputPosition(initialInputPos)
          setOrderBy(initialOrder)
          applyView(result, false)
        }
      })
      .catch(e => {
        if (active) {
          setQuery(q)
          setThreadSearch(fullSearch)
          setEmbed(embedded)
          setInputPosition(initialInputPos)
          setOrderBy(initialOrder)
          setLoadError((e as Error).message)
        }
      })
    return () => {
      active = false
    }
  }, [applyView, sourceQuery])

  useEffect(() => {
    if (busy || !embed || !query || view?.login) return
    function onFocus() {
      void load(query, false).catch(() => {})
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [busy, embed, query, view?.login, load])

  useEffect(() => {
    if (busy || !query) return
    function revalidate() {
      if (document.visibilityState === 'visible') {
        void load(query, true).catch(() => {})
      }
    }
    document.addEventListener('visibilitychange', revalidate)
    window.addEventListener('online', revalidate)
    return () => {
      document.removeEventListener('visibilitychange', revalidate)
      window.removeEventListener('online', revalidate)
    }
  }, [busy, query, load])

  const threadUrl = '/thread/?' + localizedQuery(threadSearch || query, language)
  const thread = view?.thread ?? null
  const canWrite = Boolean(view?.login) && !thread?.locked
  const canReactThread = canWrite
  const canUpvoteThread = canWrite && (thread?.viewerCanUpvote ?? true)

  const totalCount =
    thread?.comments.totalCount ??
    (gapClosed ? frontComments.length + backComments.length : frontComments.length + backComments.length + 1)
  const countLabel = messages.comments(totalCount)

  const uniqueCommentsMap = new Map<string, Comment>()
  for (const c of frontComments) uniqueCommentsMap.set(c.id, c)
  for (const c of backComments) if (!uniqueCommentsMap.has(c.id)) uniqueCommentsMap.set(c.id, c)
  const uniqueComments = Array.from(uniqueCommentsMap.values())
  const replyCount = uniqueComments.reduce((sum, c) => sum + (c.replies.totalCount ?? c.replies.nodes.length), 0)
  const reactionCount = (thread?.reactionGroups ?? []).reduce((sum, g) => sum + g.reactors.totalCount, 0)

  useEffect(() => {
    if (!view) return
    postMetadata?.({
      id: thread?.id ?? null,
      url: thread?.url ?? null,
      locked: Boolean(thread?.locked),
      commentCount: totalCount,
      replyCount,
      reactionCount,
      upvoteCount: thread?.upvoteCount ?? 0,
    })
  }, [
    view,
    thread?.id,
    thread?.url,
    thread?.locked,
    thread?.upvoteCount,
    totalCount,
    replyCount,
    reactionCount,
    postMetadata,
  ])

  useEffect(() => {
    const err = loadError || actionError
    if (err) postError?.(err)
  }, [loadError, actionError, postError])

  let head: Comment[]
  let tail: Comment[]
  let hiddenCount: number

  if (gapClosed) {
    head = orderBy === 'NEWEST' ? uniqueComments.toReversed() : uniqueComments
    tail = []
    hiddenCount = 0
  } else if (orderBy === 'NEWEST') {
    if (backComments.length > 0) {
      head = backComments.toReversed()
      tail = frontComments.toReversed()
      hiddenCount = Math.max(1, totalCount - frontComments.length - backComments.length)
    } else {
      head = frontComments.toReversed()
      tail = []
      hiddenCount = Math.max(1, totalCount - head.length)
    }
  } else {
    head = frontComments
    tail = backComments
    hiddenCount = Math.max(1, totalCount - frontComments.length - backComments.length)
  }

  const reload = async () => {
    await load(query, false)
  }

  const mutate = async (data: Payload): Promise<SubjectUpdate | undefined> => {
    let returned: SubjectUpdate | undefined
    await runAction(async () => {
      const {subject} = await request<{subject?: SubjectUpdate}>(query, data)
      if (!subject || !view?.thread) {
        await reload()
        return
      }
      returned = subject
      setView(current => {
        if (!current?.thread) return current
        const t = current.thread
        if (t.id === subject.id) return {...current, thread: {...t, ...subject}}
        return {
          ...current,
          thread: {...t, comments: {...t.comments, nodes: t.comments.nodes.map(c => updateCommentSubject(c, subject))}},
        }
      })
      setFrontComments(current => current.map(c => updateCommentSubject(c, subject)))
      setBackComments(current => current.map(c => updateCommentSubject(c, subject)))
    })
    return returned
  }

  function handleReplyAdded(parentId: string, reply: Entry) {
    setFrontComments(current => current.map(c => appendReplyToComment(c, parentId, reply)))
    setBackComments(current => current.map(c => appendReplyToComment(c, parentId, reply)))
    setView(current => {
      if (!current?.thread) return current
      return {
        ...current,
        thread: {
          ...current.thread,
          comments: {
            ...current.thread.comments,
            nodes: current.thread.comments.nodes.map(c => appendReplyToComment(c, parentId, reply)),
          },
        },
      }
    })
  }

  async function handleTopLevelPosted(created?: Comment | Entry) {
    if (created && 'replies' in created && view?.thread) {
      const createdComment = created as Comment
      const alreadyPresent =
        frontComments.some(c => c.id === createdComment.id) || backComments.some(c => c.id === createdComment.id)
      if (!alreadyPresent) {
        if (!gapClosed || backComments.length > 0) {
          setBackComments(prev => [...prev, createdComment])
        } else {
          setFrontComments(prev => [...prev, createdComment])
        }
        setView(current => {
          if (!current?.thread) return current
          return {
            ...current,
            thread: {
              ...current.thread,
              comments: {
                ...current.thread.comments,
                totalCount: (current.thread.comments.totalCount ?? totalCount) + 1,
              },
            },
          }
        })
      }
      return
    }
    await reload()
  }

  async function handleLoadMore() {
    if (loadingMore || gapClosed) return

    const loadBackward =
      orderBy === 'NEWEST' && Boolean(backPageInfo.hasPreviousPage) && Boolean(backPageInfo.startCursor)
    if (!loadBackward && !frontPageInfo.endCursor) return

    const remaining = Math.max(1, totalCount - frontComments.length - backComments.length)
    const limit = Math.min(COMMENT_PAGE_SIZE, remaining)

    setLoadingMore(true)
    setActionError('')
    try {
      const p = new URLSearchParams(query)
      p.set('limit', String(limit))
      if (loadBackward) {
        p.set('before', backPageInfo.startCursor!)
      } else {
        p.set('after', frontPageInfo.endCursor!)
      }
      const next = await request<ThreadView>(p.toString())
      const nextPage = next.thread?.comments
      const nextNodes = nextPage?.nodes ?? []
      const existingIds = new Set(uniqueComments.map(c => c.id))
      const deduped = nextNodes.filter(c => !existingIds.has(c.id))

      if (loadBackward) {
        const frontIds = new Set(frontComments.map(c => c.id))
        const newBack = [...deduped, ...backComments]
        const nextInfo = nextPage?.pageInfo ?? EMPTY_PAGE_INFO
        const closedNow =
          !nextInfo.hasPreviousPage ||
          nextNodes.some(n => frontIds.has(n.id)) ||
          deduped.length < limit ||
          frontComments.length + newBack.length >= totalCount
        setBackComments(newBack)
        setBackPageInfo(nextInfo)
        if (closedNow) setGapClosed(true)
      } else {
        const backIds = new Set(backComments.map(c => c.id))
        const newFront = [...frontComments, ...deduped]
        const nextInfo = nextPage?.pageInfo ?? EMPTY_PAGE_INFO
        const closedNow =
          !nextInfo.hasNextPage ||
          nextNodes.some(n => backIds.has(n.id)) ||
          deduped.length < limit ||
          newFront.length + backComments.length >= totalCount
        setFrontComments(newFront)
        setFrontPageInfo(nextInfo)
        if (closedNow) setGapClosed(true)
      }
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  const composerSection = view && (
    <div className={inputPosition === 'top' ? styles.composerTop : undefined}>
      <ComposerHeading className={styles.newCommentHeading}>{messages.add}</ComposerHeading>
      <Composer
        metadata={view.thread ? undefined : metadata}
        query={query}
        login={view.login}
        locked={Boolean(thread?.locked)}
        embed={embed}
        threadUrl={threadUrl}
        loginUrl={inline?.loginUrl}
        authBusy={busy}
        authError={actionError}
        onLogout={
          inline
            ? undefined
            : () =>
                void runAction(async () => {
                  await request(query, {}, '/auth/logout')
                  await reload()
                })
        }
        onSignIn={() =>
          void runAction(async () => {
            const exchanged = await signInInTab(localizedQuery(query, language), messages.allowTabs)
            const result = await load(query, true)
            if (exchanged && !result.login) throw new Error(messages.blocked)
          })
        }
        onUseSession={() =>
          void runAction(async () => {
            if (document.requestStorageAccess) await document.requestStorageAccess()
            await reload()
          })
        }
        onError={postError}
        onPosted={handleTopLevelPosted}
      />
    </div>
  )

  return (
    <Container>
      {loadError && (
        <div className={styles.errorNotice}>
          <p className={styles.errorText} role="alert">
            {loadError}
          </p>
          <div className={styles.errorActions}>
            {(embed || inline) && (
              <a className={styles.attributionLink} href={threadUrl} target="_blank" rel="noreferrer">
                {messages.continueThread}
              </a>
            )}
            <Button
              size="small"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  await reload()
                })
              }
            >
              {messages.retry}
            </Button>
          </div>
        </div>
      )}

      {!view && !loadError && (
        <div className={styles.loadingBox} role="status">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={styles.loadingLight}
            src="https://github.githubassets.com/images/mona-loading-default.gif"
            alt=""
            width={48}
            height={48}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={styles.loadingDark}
            src="https://github.githubassets.com/images/mona-loading-dark.gif"
            alt=""
            width={48}
            height={48}
          />
          <p>{messages.loadingComments}</p>
        </div>
      )}

      {view && (
        <>
          <div className={styles.discussionReactions}>
            <Reactions
              messages={messages}
              upvoteCount={thread?.upvoteCount ?? 0}
              viewerHasUpvoted={thread?.viewerHasUpvoted ?? false}
              canUpvote={canUpvoteThread}
              onToggleUpvote={nextUpvoted =>
                mutate(
                  thread
                    ? {action: 'upvote', target: thread.id, add: nextUpvoted}
                    : {action: 'upvote', add: nextUpvoted, metadata},
                ).then(() => undefined)
              }
              reactionGroups={thread?.reactionGroups}
              canReact={canReactThread}
              onToggleReaction={(content, nextReacted) =>
                mutate(
                  thread
                    ? {action: 'reaction', target: thread.id, content, add: nextReacted}
                    : {action: 'reaction', content, add: nextReacted, metadata},
                ).then(() => undefined)
              }
              position="bottom"
            />
          </div>

          {inputPosition === 'top' && composerSection}

          <header className={styles.commentsHeader}>
            <Heading className={styles.commentsTitle}>
              {thread ? (
                <a className={styles.countLink} href={thread.url} target="_blank" rel="noreferrer">
                  {countLabel}
                </a>
              ) : (
                <span>{countLabel}</span>
              )}
              {replyCount > 0 && (
                <span className={styles.replySummary}>
                  {' · '}
                  {messages.replies(replyCount)}
                </span>
              )}{' '}
              {!inline && (
                <em className={styles.attribution}>
                  - {messages.poweredBy}{' '}
                  <a className={styles.attributionLink} href="https://slug.md/" target="_blank" rel="noreferrer">
                    slug.md
                  </a>
                </em>
              )}
            </Heading>

            <SegmentedControl
              aria-label={messages.sort}
              onChange={(index: number) => setOrderBy(index === 0 ? 'OLDEST' : 'NEWEST')}
            >
              <SegmentedControl.Button selected={orderBy === 'OLDEST'}>{messages.oldest}</SegmentedControl.Button>
              <SegmentedControl.Button selected={orderBy === 'NEWEST'}>{messages.newest}</SegmentedControl.Button>
            </SegmentedControl>
          </header>

          {uniqueComments.length > 0 && (
            <div className={styles.commentsList}>
              {head.map(c => (
                <CommentCard
                  key={c.id}
                  comment={c}
                  viewerLogin={view.login}
                  query={query}
                  reload={reload}
                  canWrite={canWrite}
                  onMutate={mutate}
                  onReplyAdded={handleReplyAdded}
                  onError={postError}
                />
              ))}
              {hiddenCount > 0 && (
                <LoadMore hiddenCount={hiddenCount} loading={loadingMore} onLoadMore={() => void handleLoadMore()} />
              )}
              {tail.map(c => (
                <CommentCard
                  key={c.id}
                  comment={c}
                  viewerLogin={view.login}
                  query={query}
                  reload={reload}
                  canWrite={canWrite}
                  onMutate={mutate}
                  onReplyAdded={handleReplyAdded}
                  onError={postError}
                />
              ))}
            </div>
          )}

          {thread?.locked && <p className={styles.lockedNotice}>{messages.locked}</p>}

          {inputPosition === 'bottom' && composerSection}
        </>
      )}
    </Container>
  )
}
