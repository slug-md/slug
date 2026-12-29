import type {ComponentProps, ReactNode} from 'react'
import {Label, Timeline} from '@primer/react'
import styles from './CommentCard.module.css'

export {styles as commentStyles}

export function CommentFrame({children, authored, id}: {children: ReactNode; authored: boolean; id?: string}) {
  return (
    <div className={styles.comment}>
      <article
        id={id}
        tabIndex={id ? -1 : undefined}
        className={styles.commentArticle}
        data-viewer-authored={authored || undefined}
      >
        {children}
      </article>
    </div>
  )
}

interface Byline {
  author: {login: string; url: string}
  titleId?: string
  avatar: ReactNode
  timestamp: ReactNode
  actions?: ReactNode
  badge?: string | null
  edited?: {label: string; title: string}
  external?: boolean
}

function AuthorAvatar({author, avatar, external}: Byline) {
  return (
    <a
      className={styles.avatarLink}
      href={author.url}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer' : undefined}
      tabIndex={-1}
      aria-hidden="true"
    >
      {avatar}
    </a>
  )
}

function AuthorInfo({author, timestamp, badge, edited, external}: Byline) {
  return (
    <>
      <a
        className={styles.authorLink}
        href={author.url}
        target={external ? '_blank' : undefined}
        rel={external ? 'noreferrer' : undefined}
      >
        <span>{author.login}</span>
      </a>
      {timestamp}
      {edited && (
        <span className={styles.edited} title={edited.title}>
          • <span>{edited.label}</span>
        </span>
      )}
      {badge && <Label className={styles.authorLabel}>{badge}</Label>}
    </>
  )
}

export function CommentHeader(props: Byline) {
  return (
    <header className={styles.commentHeader}>
      <h2 id={props.titleId} className={styles.commentTitle}>
        <span className={styles.titleMeta}>
          <AuthorAvatar {...props} />
          <AuthorInfo {...props} />
        </span>
      </h2>
      {props.actions}
    </header>
  )
}

export function ReplyTimeline({children}: {children: ReactNode}) {
  return <Timeline clipSidebar="start">{children}</Timeline>
}

export function ReplyItem({
  authored,
  children,
  id,
  ...byline
}: Byline & {authored: boolean; children: ReactNode; id?: string}) {
  return (
    <Timeline.Item className={styles.reply} data-viewer-authored={authored || undefined}>
      <Timeline.Badge>
        <AuthorAvatar {...byline} />
      </Timeline.Badge>
      <Timeline.Body>
        <div id={id} tabIndex={id ? -1 : undefined}>
          <div className={styles.replyHeader}>
            <h3 id={byline.titleId} className={styles.replyTitle}>
              <span className={styles.titleMeta}>
                <AuthorInfo {...byline} />
              </span>
            </h3>
            {byline.actions}
          </div>
          {children}
        </div>
      </Timeline.Body>
    </Timeline.Item>
  )
}

export function ReplyPrompt(props: ComponentProps<'button'>) {
  return <button type="button" className={styles.replyPromptButton} {...props} />
}
