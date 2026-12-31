import {createEffect, createSignal, onSettled} from 'solid-js'
import {dynamic} from '@solidjs/web'
import type {Reply} from '../model'
import {Avatar, Timestamp} from '../shared'
import {commentUrl, profileUrl} from '../urls'
import {Button} from './Fields'
import {KebabHorizontalIcon, TrashIcon} from './Icons'
import styles from './CommentCard.module.css'

function Options(props: {titleId: string; disabled: boolean; onDelete: () => void}) {
  const [open, setOpen] = createSignal(false)
  let container!: HTMLDivElement
  let trigger!: HTMLButtonElement
  let item!: HTMLButtonElement

  function dismiss() {
    setOpen(false)
    trigger.focus()
  }

  function show() {
    setOpen(true)
    onSettled(() => item.focus())
  }

  createEffect(open, visible => {
    if (!visible) return
    function outside(event: Event) {
      if (!container.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  })

  return (
    <div class={styles.options} ref={node => (container = node)}>
      <Button
        ref={node => (trigger = node)}
        aria-label="Comment options"
        aria-describedby={props.titleId}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        size="small"
        variant="invisible"
        disabled={props.disabled}
        onClick={() => (open() ? dismiss() : show())}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            show()
          }
        }}
      >
        <KebabHorizontalIcon />
      </Button>
      {open() && (
        <div class={styles.menu} role="menu" aria-label="Comment options">
          <button
            ref={node => (item = node)}
            type="button"
            role="menuitem"
            tabindex={-1}
            class={styles.delete}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault()
                dismiss()
              }
            }}
            onClick={() => {
              dismiss()
              props.onDelete()
            }}
          >
            <TrashIcon /> Delete comment
          </button>
        </div>
      )}
    </div>
  )
}

interface Props {
  comment: Reply
  reply: boolean
  permalink: string
  authorId: number
  disabled: boolean
  onDelete?: () => void
}

export function CommentHeader(props: Props) {
  const author = () => props.comment.author
  const titleId = () => 'byline-' + props.comment.id
  const Title = dynamic(() => (props.reply ? 'h3' : 'h2'))
  return (
    <header class={props.reply ? styles.replyHeader : styles.commentHeader}>
      <Title id={titleId()} class={props.reply ? styles.replyTitle : styles.commentTitle}>
        <span class={styles.titleMeta}>
          <a class={styles.avatarLink} href={profileUrl(author())} tabindex={-1} aria-hidden="true">
            <Avatar id={author().id} src={author().avatarUrl} size={props.reply ? 30 : 32} />
          </a>
          <a class={styles.authorLink} href={profileUrl(author())}>
            {author().login}
          </a>
          <a class={styles.timeLink} href={commentUrl(props.permalink, props.comment.id)} title="Link to comment">
            <Timestamp time={props.comment.createdAt} />
          </a>
          {props.comment.editedAt != null && (
            <span class={styles.edited} title={new Date(props.comment.editedAt).toUTCString()}>
              • <span>edited</span>
            </span>
          )}
          {author().id === props.authorId && <span class={styles.authorLabel}>Author</span>}
        </span>
      </Title>
      {props.onDelete && <Options titleId={titleId()} onDelete={props.onDelete} disabled={props.disabled} />}
    </header>
  )
}
