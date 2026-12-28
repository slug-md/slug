import {type ComponentProps, startTransition, useId, useLayoutEffect, useOptimistic, useRef, useState} from 'react'
import {ArrowUpIcon, SmileyIcon} from '@primer/octicons-react'
import type {ReactionContent} from '@slug/contract'
import clsx from 'clsx'
import styles from './Reactions.module.css'

export interface Reaction {
  content: ReactionContent
  viewerHasReacted: boolean
  reactors: {totalCount: number}
}

export const reactionMessages = {
  upvote: 'Upvote',
  addReaction: 'Add reaction',
  pickReaction: 'Pick a reaction',
  reactions: {LAUGH: 'Laugh', HOORAY: 'Hooray', CONFUSED: 'Confused', HEART: 'Heart', ROCKET: 'Rocket', EYES: 'Eyes'},
}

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
  messages?: typeof reactionMessages
  signInUrl?: string
  upvoteCount?: number
  viewerHasUpvoted?: boolean
  canUpvote?: boolean
  onToggleUpvote?: (nextUpvoted: boolean) => Promise<void>
  reactionGroups?: Reaction[]
  canReact: boolean
  onToggleReaction: (content: ReactionContent, nextReacted: boolean) => Promise<void>
  position?: 'top' | 'bottom'
}

function Action({
  signInUrl,
  signInLabel,
  children,
  ...props
}: ComponentProps<'button'> & {signInUrl?: string; signInLabel: string}) {
  if (signInUrl)
    return (
      <a className={props.className} href={signInUrl} aria-label={signInLabel}>
        {children}
      </a>
    )
  return (
    <button type="button" {...props}>
      {children}
    </button>
  )
}

export function Reactions({
  messages = reactionMessages,
  signInUrl,
  upvoteCount,
  viewerHasUpvoted = false,
  canUpvote = false,
  onToggleUpvote,
  reactionGroups,
  canReact,
  onToggleReaction,
  position = 'top',
}: ReactionsProps) {
  function reactionLabel(content: ReactionContent) {
    if (content === 'THUMBS_UP') return '+1'
    if (content === 'THUMBS_DOWN') return '-1'
    return messages.reactions[content]
  }
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const anchorName = '--reactions-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const menuContainerRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [optimisticReactions, setOptimisticReactions] = useOptimistic(reactionGroups ?? [])
  const [optimisticUpvote, setOptimisticUpvote] = useOptimistic(
    upvoteCount !== undefined ? {upvoteCount, viewerHasUpvoted} : null,
  )

  useLayoutEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const controller = new AbortController()
    document.addEventListener('pointerdown', onPointerDown, {signal: controller.signal})
    // Older browsers need a fallback for CSS anchor positioning.
    if (!CSS.supports('(position-area: block-start span-all) and (justify-self: anchor-center)')) {
      function placeMenu() {
        const menu = menuRef.current
        const trigger = triggerRef.current?.getBoundingClientRect()
        if (!menu || !trigger) return
        const width = document.documentElement.clientWidth
        const height = window.innerHeight
        const left = trigger.left + (trigger.width - menu.offsetWidth) / 2
        const below = height - trigger.bottom
        const above = trigger.top
        const room = menu.offsetHeight + 8
        const bottom = position === 'bottom' ? below >= room || below > above : above < room && below > above
        const top = bottom ? trigger.bottom + 8 : trigger.top - room
        menu.style.left = Math.max(8, Math.min(width - menu.offsetWidth - 8, left)) + 'px'
        menu.style.top = Math.max(8, Math.min(height - room, top)) + 'px'
      }
      placeMenu()
      window.addEventListener('resize', placeMenu, {signal: controller.signal})
      window.addEventListener('scroll', placeMenu, {capture: true, signal: controller.signal})
    }
    return () => controller.abort()
  }, [open, position])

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
        <Action
          signInUrl={signInUrl}
          signInLabel={`Sign in to upvote (${optimisticUpvote.upvoteCount})`}
          className={styles.upvoteButton}
          aria-label={`${messages.upvote} (${optimisticUpvote.upvoteCount})`}
          aria-pressed={optimisticUpvote.viewerHasUpvoted}
          disabled={!canUpvote}
          aria-disabled={pending || undefined}
          onClick={handleUpvote}
        >
          <ArrowUpIcon size={16} />
          <span className={styles.upvoteCount}>{optimisticUpvote.upvoteCount}</span>
        </Action>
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
        <Action
          signInUrl={signInUrl}
          signInLabel="Sign in to react"
          ref={triggerRef}
          style={{anchorName}}
          className={styles.reactionToggle}
          aria-label={messages.addReaction}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!canReact}
          aria-disabled={pending || undefined}
          onClick={event => {
            if (pending) return
            const keyboardActivation = event.detail === 0
            const nextOpen = !open
            setOpen(nextOpen)
            if (nextOpen && keyboardActivation) {
              requestAnimationFrame(() => focusItem(0))
            }
          }}
          onKeyDown={event => {
            if (pending) return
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
        </Action>

        {open && (
          <div
            ref={menuRef}
            style={{positionAnchor: anchorName}}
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
                  onClick={() => handleSelectReaction(item.content, true)}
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
        <Action
          signInUrl={signInUrl}
          signInLabel={`Sign in to react with ${reactionLabel(item.content)} (${group.reactors.totalCount})`}
          key={item.content}
          className={styles.reactionButton}
          aria-label={`${reactionLabel(item.content)} (${group.reactors.totalCount})`}
          aria-pressed={group.viewerHasReacted}
          disabled={!canReact}
          aria-disabled={pending || undefined}
          onClick={() => handleSelectReaction(item.content, group.reactors.totalCount === 1 && group.viewerHasReacted)}
        >
          <span aria-hidden="true">{item.emoji}</span>
          <span className={styles.reactionCount}>{group.reactors.totalCount}</span>
        </Action>
      ))}
    </div>
  )
}
