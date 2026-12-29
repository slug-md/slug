import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js'
import {dynamic} from '@solidjs/web'
import {Button} from './Button'
import {Composer} from './Composer'
import {CommentCard} from './CommentCard'
import {LoadMore} from './LoadMore'
import {Reactions} from './Reactions'
import {signInInTab} from './embedLogin'
import {CommentLanguage, commentMessages, localizedQuery, useCommentLanguage} from './i18n'
import {useEmbed} from './useEmbed'
import {request, type Payload} from './api'
import type {Comment, Entry, ThreadView, SubjectUpdate} from './types'
import {readComments, insertPage} from './commentPages'
import styles from './Discussion.module.css'

type CommentOrder = 'OLDEST' | 'NEWEST'

const COMMENT_PAGE_SIZE = 15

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

export function Discussion() {
  const url = new URL(location.href)
  const frame = useEmbed(url)
  const loading = document.querySelector<HTMLElement>('.loadingBox')!
  createEffect(frame.language, lang => {
    if (loading.isConnected) loading.querySelector('p')!.textContent = commentMessages[lang].loadingComments
    document.documentElement.lang = lang
    document.title = commentMessages[lang].title + ' · Slug'
  })
  return (
    <CommentLanguage value={frame.language}>
      <Thread frame={frame} params={url.searchParams} loading={loading} />
    </CommentLanguage>
  )
}

interface ThreadProps {
  params: URLSearchParams
  frame?: ReturnType<typeof useEmbed>
  loading?: HTMLElement
  loginUrl?: string
}

export function Thread({frame, params, loading, loginUrl}: ThreadProps) {
  const {embed, metadata, postMetadata, postError} = frame ?? {}
  const language = useCommentLanguage()
  const messages = () => commentMessages[language()]
  const inline = !frame
  const Title = dynamic(() => (inline ? 'h2' : 'h1'))
  const ComposerTitle = dynamic(() => (inline ? 'h3' : 'h2'))
  const composerFirst = params.get('inputPosition') === 'top'
  const [order, setOrder] = createSignal<CommentOrder>(
    params.get('order')?.toLowerCase() === 'newest' ? 'NEWEST' : 'OLDEST',
  )
  params.delete('embed')
  params.delete('lang')
  const threadSearch = params.toString()
  const threadUrl = () => '/thread/?' + localizedQuery(threadSearch, language())
  params.delete('inputPosition')
  params.delete('order')
  const query = params.toString()

  const [view, setView] = createSignal<ThreadView>()
  const [comments, setComments] = createSignal(readComments(null))
  const [loadError, setLoadError] = createSignal('')
  const [actionError, setActionError] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [loadingMore, setLoadingMore] = createSignal(false)
  const thread = () => view()?.thread
  const canWrite = () => Boolean(view()?.login) && !thread()?.locked
  const ordered = createMemo(() => (order() === 'NEWEST' ? comments().nodes.toReversed() : comments().nodes))
  const hidden = () =>
    comments().after || comments().before ? Math.max(1, comments().totalCount - comments().nodes.length) : 0
  const divider = () => {
    const {split, nodes} = comments()
    return order() === 'NEWEST' && split < nodes.length ? nodes.length - split : split
  }
  const countLabel = () => messages().comments(comments().totalCount)
  const replyCount = createMemo(() =>
    comments().nodes.reduce((sum, c) => sum + (c.replies.totalCount ?? c.replies.nodes.length), 0),
  )

  let revision = 0
  async function load(preserveExpanded = false) {
    const current = ++revision
    const result = await request<ThreadView>(query)
    if (current === revision) {
      const preserve = preserveExpanded && thread()?.id === result.thread?.id && view()?.login === result.login
      setView(result)
      setComments(previous => readComments(result.thread, preserve ? previous : undefined))
      setLoadError('')
    }
    return result
  }

  async function reload() {
    await load()
  }

  reload()
    .catch(e => setLoadError((e as Error).message))
    .finally(() => loading?.remove())

  // Returning to an embedded thread can fire focus, visibility and online
  // events together. Explicit reloads after signing in or out must still run.
  let revalidating = false
  async function revalidate() {
    if (revalidating || (!view() && !loadError()) || busy() || loadingMore() || document.visibilityState !== 'visible')
      return
    revalidating = true
    try {
      await load(true)
    } catch {
      // Keep the current thread or its retry prompt until the next refresh.
    } finally {
      revalidating = false
    }
  }
  function onFocus() {
    if (embed && !view()?.login) revalidate()
  }
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', revalidate)
  window.addEventListener('online', revalidate)
  onCleanup(() => {
    revision++
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', revalidate)
    window.removeEventListener('online', revalidate)
  })

  createEffect(
    () => {
      if (!view()) return
      const t = thread()
      return {
        id: t?.id ?? null,
        url: t?.url ?? null,
        locked: Boolean(t?.locked),
        commentCount: comments().totalCount,
        replyCount: replyCount(),
        reactionCount: (t?.reactionGroups ?? []).reduce((sum, g) => sum + g.reactors.totalCount, 0),
        upvoteCount: t?.upvoteCount ?? 0,
      }
    },
    data => {
      if (data) postMetadata?.(data)
    },
  )

  createEffect(
    () => loadError() || actionError(),
    error => {
      if (error) postError?.(error)
    },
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

  async function mutate(data: Payload) {
    let returned: SubjectUpdate | undefined
    await runAction(async () => {
      const {subject} = await request<{subject?: SubjectUpdate}>(query, data)
      if (!subject || !thread()) {
        await reload()
        return
      }
      returned = subject
      if (thread()?.id === subject.id) {
        setView(current => (current?.thread ? {...current, thread: {...current.thread, ...subject}} : current))
      } else {
        setComments(current => ({...current, nodes: current.nodes.map(c => updateCommentSubject(c, subject))}))
      }
    })
    return returned
  }

  function handleReplyAdded(parentId: string, reply: Entry) {
    setComments(current => ({...current, nodes: current.nodes.map(c => appendReplyToComment(c, parentId, reply))}))
  }

  async function handleTopLevelPosted(created?: Comment | Entry) {
    if (!created || !('replies' in created) || !thread()) {
      await reload()
      return
    }
    setComments(current =>
      current.nodes.some(c => c.id === created.id)
        ? current
        : {
            ...current,
            nodes: [...current.nodes, created],
            totalCount: current.totalCount + 1,
          },
    )
  }

  async function handleLoadMore() {
    if (loadingMore() || !hidden()) return
    const {before, after} = comments()
    const backward = order() === 'NEWEST' && Boolean(before)
    const cursor = backward ? before : after
    if (!cursor) return

    setLoadingMore(true)
    setActionError('')
    try {
      const p = new URLSearchParams(query)
      p.set('limit', String(Math.min(COMMENT_PAGE_SIZE, hidden())))
      p.set(backward ? 'before' : 'after', cursor)
      const next = await request<ThreadView>(p.toString())
      const page = next.thread?.comments
      if (page) setComments(current => insertPage(current, page, backward))
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  function ComposerSection() {
    return (
      <div class={composerFirst ? styles.composerTop : undefined}>
        <ComposerTitle class={styles.newCommentHeading}>{messages().add}</ComposerTitle>
        <Composer
          metadata={thread() ? undefined : metadata?.()}
          query={query}
          login={view()?.login}
          locked={Boolean(thread()?.locked)}
          embed={embed}
          threadUrl={threadUrl()}
          loginUrl={loginUrl}
          authBusy={busy()}
          authError={actionError()}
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
              const exchanged = await signInInTab(localizedQuery(query, language()), messages().allowTabs)
              const result = await load(true)
              if (exchanged && !result.login) throw new Error(messages().blocked)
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
  }

  const threadTarget = () => (thread() ? {target: thread()?.id} : {metadata: metadata?.()})

  return (
    <>
      <Show when={inline && !view() && !loadError()}>
        <p role="status">{messages().loadingComments}</p>
      </Show>
      <Show when={loadError()}>
        <div class={styles.errorNotice}>
          <p class={styles.errorText} role="alert">
            {loadError()}
          </p>
          <div class={styles.errorActions}>
            {(embed || inline) && (
              <a class={styles.attributionLink} href={threadUrl()} target="_blank" rel="noreferrer">
                {messages().continueThread}
              </a>
            )}
            <Button size="small" disabled={busy()} onClick={() => void runAction(reload)}>
              {messages().retry}
            </Button>
          </div>
        </div>
      </Show>
      <Show when={Boolean(view())}>
        <div class={styles.discussionReactions}>
          <Reactions
            upvoteCount={thread()?.upvoteCount ?? 0}
            viewerHasUpvoted={thread()?.viewerHasUpvoted ?? false}
            canUpvote={canWrite() && (thread()?.viewerCanUpvote ?? true)}
            onToggleUpvote={async add => {
              await mutate({action: 'upvote', add, ...threadTarget()})
            }}
            reactionGroups={thread()?.reactionGroups}
            canReact={canWrite()}
            onToggleReaction={async (content, add) => {
              await mutate({action: 'reaction', content, add, ...threadTarget()})
            }}
            position="bottom"
          />
        </div>
        {composerFirst && <ComposerSection />}
        <header class={styles.commentsHeader}>
          <Title class={styles.commentsTitle}>
            {thread() ? (
              <a class={styles.countLink} href={thread()?.url} target="_blank" rel="noreferrer">
                {countLabel()}
              </a>
            ) : (
              <span>{countLabel()}</span>
            )}
            {replyCount() > 0 && (
              <span class={styles.replySummary}>
                {' · '}
                {messages().replies(replyCount())}
              </span>
            )}
            {!inline && (
              <em class={styles.attribution}>
                {' - '}
                {messages().poweredBy}{' '}
                <a class={styles.attributionLink} href="https://slug.md/" target="_blank" rel="noreferrer">
                  slug.md
                </a>
              </em>
            )}
          </Title>
          <div class={styles.sort} role="group" aria-label={messages().sort}>
            <button
              class={styles.sortButton}
              type="button"
              data-label={messages().oldest}
              aria-pressed={order() === 'OLDEST' ? 'true' : 'false'}
              onClick={() => setOrder('OLDEST')}
            >
              {messages().oldest}
            </button>
            <button
              class={styles.sortButton}
              type="button"
              data-label={messages().newest}
              aria-pressed={order() === 'NEWEST' ? 'true' : 'false'}
              onClick={() => setOrder('NEWEST')}
            >
              {messages().newest}
            </button>
          </div>
        </header>

        <Show when={ordered().length > 0}>
          <div class={styles.commentsList}>
            <For each={ordered()} keyed={item => item.id}>
              {(comment, index) => (
                <>
                  <CommentCard
                    comment={comment()}
                    inline={inline}
                    viewerLogin={view()?.login}
                    query={query}
                    reload={reload}
                    canWrite={canWrite()}
                    onMutate={mutate}
                    onReplyAdded={handleReplyAdded}
                    onError={postError}
                  />
                  <Show when={hidden() > 0 && index() + 1 === divider()}>
                    <LoadMore hiddenCount={hidden()} loading={loadingMore()} onLoadMore={() => void handleLoadMore()} />
                  </Show>
                </>
              )}
            </For>
          </div>
        </Show>
        {thread()?.locked && <p class={styles.lockedNotice}>{messages().locked}</p>}
        {!composerFirst && <ComposerSection />}
      </Show>
    </>
  )
}
