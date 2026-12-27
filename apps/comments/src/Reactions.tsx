import {useCommentMessages} from './i18n'
import {startTransition, useEffect, useOptimistic, useRef, useState} from 'react'
import {ArrowUpIcon, SmileyIcon} from '@primer/octicons-react'
import type {ReactionContent} from '@slug/contract'
import clsx from 'clsx'
import type {Reaction} from './types'
import styles from './Reactions.module.css'

export const REACTION_ITEMS: ReadonlyArray<{content: ReactionContent; emoji: string}> = [
  {content: 'THUMBS_UP', emoji: '👍'},
  {content: 'THUMBS_DOWN', emoji: '👎'},
  {content: 'LAUGH', emoji: '😄'},
  {content: 'HOORAY', emoji: '🎉'},
  {content: 'CONFUSED', emoji: '😕'},
  {content: 'HEART', emoji: '❤️'},
  {content: 'ROCKET', emoji: '🚀'},
  {content: 'EYES', emoji: '👀'},
]

function toggleReactionGroups(groups: Reaction[], content: ReactionContent): Reaction[] {
  const existing = groups.find(g => g.content === content)
  if (!existing) {
    return [...groups, {content, viewerHasReacted: true, reactors: {totalCount: 1}}]
  }
  const nextCount = existing.viewerHasReacted
    ? Math.max(0, existing.reactors.totalCount - 1)
    : existing.reactors.totalCount + 1
  return groups.map(g =>
    g.content === content ? {...g, viewerHasReacted: !g.viewerHasReacted, reactors: {totalCount: nextCount}} : g,
  )
}

export interface ReactionsProps {
  upvoteCount?: number
  viewerHasUpvoted?: boolean
  canUpvote?: boolean
  onToggleUpvote?: (nextUpvoted: boolean) => Promise<void>
  reactionGroups?: Reaction[]
  canReact: boolean
  onToggleReaction: (content: ReactionContent, nextReacted: boolean) => Promise<void>
  position?: 'top' | 'bottom'
}

export function Reactions({
  upvoteCount,
  viewerHasUpvoted = false,
  canUpvote = false,
  onToggleUpvote,
  reactionGroups,
  canReact,
  onToggleReaction,
  position = 'top',
}: ReactionsProps) {
  const messages = useCommentMessages()
  function reactionLabel(content: ReactionContent) {
    if (content === 'THUMBS_UP') return '+1'
    if (content === 'THUMBS_DOWN') return '-1'
    return messages.reactions[content]
  }
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const menuContainerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [optimisticReactions, setOptimisticReactions] = useOptimistic(reactionGroups ?? [])
  const [optimisticUpvote, setOptimisticUpvote] = useOptimistic(
    upvoteCount !== undefined ? {upvoteCount, viewerHasUpvoted} : null,
  )

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function focusItem(index: number) {
    const normalized = (index + REACTION_ITEMS.length) % REACTION_ITEMS.length
    itemRefs.current[normalized]?.focus()
  }

  function handleSelectReaction(content: ReactionContent, restoreTriggerFocus: boolean) {
    if (!canReact || pending) return
    const current = optimisticReactions.find(g => g.content === content)
    const nextReacted = !current?.viewerHasReacted
    setOpen(false)
    if (restoreTriggerFocus) {
      triggerRef.current?.focus()
    }
    setPending(true)
    startTransition(async () => {
      setOptimisticReactions(toggleReactionGroups(optimisticReactions, content))
      try {
        await onToggleReaction(content, nextReacted)
      } finally {
        setPending(false)
      }
    })
  }

  function handleUpvote() {
    if (!canUpvote || !onToggleUpvote || !optimisticUpvote || pending) return
    const nextUpvoted = !optimisticUpvote.viewerHasUpvoted
    const nextCount = nextUpvoted ? optimisticUpvote.upvoteCount + 1 : Math.max(0, optimisticUpvote.upvoteCount - 1)
    setPending(true)
    startTransition(async () => {
      setOptimisticUpvote({upvoteCount: nextCount, viewerHasUpvoted: nextUpvoted})
      try {
        await onToggleUpvote(nextUpvoted)
      } finally {
        setPending(false)
      }
    })
  }

  const activeReactions = REACTION_ITEMS.flatMap(item => {
    const group = optimisticReactions.find(g => g.content === item.content)
    return group && group.reactors.totalCount > 0 ? [{item, group}] : []
  })

  return (
    <div className={styles.container}>
      {optimisticUpvote !== null && (
        <button
          type="button"
          className={styles.upvoteButton}
          aria-label={`${messages.upvote} (${optimisticUpvote.upvoteCount})`}
          aria-pressed={optimisticUpvote.viewerHasUpvoted}
          disabled={!canUpvote || pending}
          onClick={handleUpvote}
        >
          <ArrowUpIcon size={16} />
          <span className={styles.upvoteCount}>{optimisticUpvote.upvoteCount}</span>
        </button>
      )}

      <div
        ref={menuContainerRef}
        className={styles.menuContainer}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setOpen(false)
          }
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          className={styles.reactionToggle}
          aria-label={messages.addReaction}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!canReact || pending}
          onClick={event => {
            const keyboardActivation = event.detail === 0
            const nextOpen = !open
            setOpen(nextOpen)
            if (nextOpen && keyboardActivation) {
              requestAnimationFrame(() => focusItem(0))
            }
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setOpen(true)
              const startIndex = event.key === 'ArrowUp' ? REACTION_ITEMS.length - 1 : 0
              requestAnimationFrame(() => focusItem(startIndex))
            } else if (event.key === 'Escape' && open) {
              event.preventDefault()
              setOpen(false)
            }
          }}
        >
          <SmileyIcon size={16} />
        </button>

        {open && (
          <div
            role="menu"
            aria-label={messages.pickReaction}
            className={clsx(styles.dropdownMenu, position === 'bottom' && styles.dropdownMenuBottom)}
          >
            {REACTION_ITEMS.map((item, index) => {
              const hasReacted = !!optimisticReactions.find(g => g.content === item.content)?.viewerHasReacted
              return (
                <button
                  key={item.content}
                  ref={el => {
                    itemRefs.current[index] = el
                  }}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={hasReacted}
                  aria-label={reactionLabel(item.content)}
                  tabIndex={-1}
                  disabled={!canReact || pending}
                  className={styles.dropdownItem}
                  onClick={event => handleSelectReaction(item.content, event.detail === 0)}
                  onKeyDown={event => {
                    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                      event.preventDefault()
                      focusItem(index + 1)
                    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                      event.preventDefault()
                      focusItem(index - 1)
                    } else if (event.key === 'Home') {
                      event.preventDefault()
                      focusItem(0)
                    } else if (event.key === 'End') {
                      event.preventDefault()
                      focusItem(REACTION_ITEMS.length - 1)
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      event.stopPropagation()
                      setOpen(false)
                      triggerRef.current?.focus()
                    }
                  }}
                >
                  <span aria-hidden="true">{item.emoji}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {activeReactions.map(({item, group}) => (
        <button
          key={item.content}
          type="button"
          className={styles.reactionButton}
          aria-label={`${reactionLabel(item.content)} (${group.reactors.totalCount})`}
          aria-pressed={group.viewerHasReacted}
          disabled={!canReact || pending}
          onClick={() => handleSelectReaction(item.content, false)}
        >
          <span aria-hidden="true">{item.emoji}</span>
          <span className={styles.reactionCount}>{group.reactors.totalCount}</span>
        </button>
      ))}
    </div>
  )
}
