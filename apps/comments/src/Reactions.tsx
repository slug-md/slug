import type {ReactionContent} from '@slug/contract'
import clsx from 'clsx'
import {createEffect, createMemo, createSignal, createUniqueId, For, omit, onSettled, Show} from 'solid-js'
import type {ComponentProps} from '@solidjs/web'
import {Icon} from './Icon'
import {useCommentMessages} from './i18n'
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
  signInUrl?: string
  upvoteCount?: number
  viewerHasUpvoted?: boolean
  canUpvote?: boolean
  onToggleUpvote?: (nextUpvoted: boolean) => Promise<unknown>
  reactionGroups?: Reaction[]
  canReact: boolean
  onToggleReaction: (content: ReactionContent, nextReacted: boolean) => Promise<unknown>
  position?: 'top' | 'bottom'
}

// Only one action is pending per subject. When it settles, the updated server
// props (or the previous props after an error) become visible again.
type Pending = {groups: Reaction[]} | {count: number; upvoted: boolean}

// Signed-out forum readers can follow the sign-in link without JavaScript.
// The comments iframe has its own login flow and shows disabled buttons.
function Action(props: ComponentProps<'button'> & {signInUrl?: string; signInLabel: string}) {
  const rest = omit(props, 'signInUrl', 'signInLabel', 'children')
  return (
    <Show
      when={props.signInUrl}
      fallback={
        <button type="button" {...rest}>
          {props.children}
        </button>
      }
    >
      <a href={props.signInUrl} class={props.class} aria-label={props.signInLabel}>
        {props.children}
      </a>
    </Show>
  )
}

export function Reactions(props: ReactionsProps) {
  const messages = useCommentMessages()
  const [open, setOpen] = createSignal(false)
  const [pending, setPending] = createSignal<Pending | null>(null)
  let menuContainer!: HTMLDivElement
  let trigger!: HTMLButtonElement
  let menu!: HTMLDivElement
  const anchor = '--reactions-' + createUniqueId().replace(/[^a-zA-Z0-9_-]/g, '')

  function reactionLabel(content: ReactionContent) {
    if (content === 'THUMBS_UP') return '+1'
    if (content === 'THUMBS_DOWN') return '-1'
    return messages().reactions[content]
  }

  const groups = createMemo(() => {
    const action = pending()
    return action && 'groups' in action ? action.groups : (props.reactionGroups ?? [])
  })
  const upvote = createMemo(() => {
    const action = pending()
    return action && 'upvoted' in action ? action : {count: props.upvoteCount, upvoted: props.viewerHasUpvoted ?? false}
  })
  const activeReactions = createMemo(() =>
    REACTION_ITEMS.flatMap(item => {
      const group = groups().find(g => g.content === item.content)
      return group && group.reactors.totalCount > 0 ? [{...item, group}] : []
    }),
  )

  createEffect(open, visible => {
    if (!visible) return
    function dismissOutside(event: Event) {
      if (!menuContainer.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    // Position the picker within the viewport on narrow, nested replies.
    // Older browsers need a fallback for CSS anchor positioning.
    function placeMenu() {
      const rect = trigger.getBoundingClientRect()
      const left = rect.left + (rect.width - menu.offsetWidth) / 2
      const below = window.innerHeight - rect.bottom
      const room = menu.offsetHeight + 8
      const bottom =
        props.position === 'bottom' ? below >= room || below > rect.top : rect.top < room && below > rect.top
      const top = bottom ? rect.bottom + 8 : rect.top - room
      menu.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - menu.offsetWidth - 8, left)) + 'px'
      menu.style.top = Math.max(8, Math.min(window.innerHeight - room, top)) + 'px'
    }
    if (!CSS.supports('(position-area: block-start span-all) and (justify-self: anchor-center)')) {
      placeMenu()
      window.addEventListener('resize', placeMenu)
      window.addEventListener('scroll', placeMenu, true)
    }
    return () => {
      window.removeEventListener('resize', placeMenu)
      window.removeEventListener('scroll', placeMenu, true)
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
    }
  })

  function focusItem(index: number) {
    const items = menuContainer.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')
    items[(index + items.length) % items.length]?.focus()
  }

  function openWithFocus(index: number) {
    setOpen(true)
    onSettled(() => focusItem(index))
  }

  async function selectReaction(content: ReactionContent, restoreTriggerFocus: boolean) {
    if (!props.canReact || pending()) return
    const current = groups().find(g => g.content === content)
    setOpen(false)
    if (restoreTriggerFocus) trigger.focus()
    setPending({groups: toggleReactionGroups(groups(), content)})
    try {
      await props.onToggleReaction(content, !current?.viewerHasReacted)
    } finally {
      setPending(null)
    }
  }

  async function toggleUpvote() {
    const {count, upvoted} = upvote()
    if (!props.canUpvote || !props.onToggleUpvote || count === undefined || pending()) return
    setPending({count: upvoted ? Math.max(0, count - 1) : count + 1, upvoted: !upvoted})
    try {
      await props.onToggleUpvote(!upvoted)
    } finally {
      setPending(null)
    }
  }

  function onItemKeyDown(event: KeyboardEvent, index: number) {
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        focusItem(index + 1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        focusItem(index - 1)
        break
      case 'Home':
        focusItem(0)
        break
      case 'End':
        focusItem(-1)
        break
      case 'Escape':
        event.stopPropagation()
        setOpen(false)
        trigger.focus()
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div class={styles.container}>
      <Show when={upvote().count !== undefined}>
        <Action
          signInUrl={props.signInUrl}
          signInLabel={`Sign in to upvote (${upvote().count})`}
          class={styles.upvoteButton}
          aria-label={`${messages().upvote} (${upvote().count})`}
          aria-pressed={upvote().upvoted ? 'true' : 'false'}
          disabled={!props.canUpvote || !!pending()}
          onClick={() => void toggleUpvote()}
        >
          <Icon name="arrow-up" />
          <span class={styles.upvoteCount}>{upvote().count}</span>
        </Action>
      </Show>

      <div
        ref={element => (menuContainer = element)}
        class={styles.menuContainer}
        style={{'--reaction-anchor': anchor}}
      >
        <Action
          signInUrl={props.signInUrl}
          signInLabel="Sign in to react"
          ref={element => (trigger = element)}
          class={styles.reactionToggle}
          aria-label={messages().addReaction}
          aria-haspopup="menu"
          aria-expanded={open() ? 'true' : 'false'}
          disabled={!props.canReact}
          aria-disabled={pending() ? 'true' : undefined}
          onClick={event => {
            if (pending()) return
            if (!open() && event.detail === 0) openWithFocus(0)
            else setOpen(!open())
          }}
          onKeyDown={event => {
            if (pending()) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              openWithFocus(event.key === 'ArrowUp' ? -1 : 0)
            } else if (event.key === 'Escape' && open()) {
              event.preventDefault()
              setOpen(false)
            }
          }}
        >
          <Icon name="smiley" />
        </Action>

        <Show when={open()}>
          <div
            ref={element => (menu = element)}
            role="menu"
            aria-label={messages().pickReaction}
            class={clsx(styles.dropdownMenu, props.position === 'bottom' && styles.dropdownMenuBottom)}
          >
            <For each={REACTION_ITEMS}>
              {(item, index) => (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={groups().find(g => g.content === item.content)?.viewerHasReacted ? 'true' : 'false'}
                  aria-label={reactionLabel(item.content)}
                  tabindex={-1}
                  disabled={!props.canReact || !!pending()}
                  class={styles.dropdownItem}
                  onClick={event => void selectReaction(item.content, event.detail === 0)}
                  onKeyDown={event => onItemKeyDown(event, index())}
                >
                  <span aria-hidden="true">{item.emoji}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>

      <For each={activeReactions()} keyed={item => item.content}>
        {item => (
          <Action
            signInUrl={props.signInUrl}
            signInLabel={`Sign in to react with ${reactionLabel(item().content)} (${item().group.reactors.totalCount})`}
            class={styles.reactionButton}
            aria-label={`${reactionLabel(item().content)} (${item().group.reactors.totalCount})`}
            aria-pressed={item().group.viewerHasReacted ? 'true' : 'false'}
            disabled={!props.canReact || !!pending()}
            onClick={() => void selectReaction(item().content, false)}
          >
            <span aria-hidden="true">{item().emoji}</span>
            <span class={styles.reactionCount}>{item().group.reactors.totalCount}</span>
          </Action>
        )}
      </For>
    </div>
  )
}
