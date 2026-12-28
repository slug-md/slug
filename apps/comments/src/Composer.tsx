import {CommentLanguage, localizedQuery, useCommentMessages} from './i18n'
import {type FormEvent, useContext, useState} from 'react'
import {Button, LinkButton} from '@primer/react'
import {ComposerTabs} from '@slug/comment-ui/ComposerTabs'
import {MarkGithubIcon, MarkdownIcon, SignOutIcon} from '@primer/octicons-react'
import {SafeHtml} from './SafeHtml'
import {request} from './api'
import type {Comment, Entry} from './types'
import styles from './Composer.module.css'

const MARKDOWN_DOCS_URL =
  'https://docs.github.com/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax'

export interface ComposerProps {
  metadata?: import('@slug/contract').ArticleMetadata
  query: string
  target?: string
  login?: string | null
  locked?: boolean
  embed?: boolean
  threadUrl?: string
  loginUrl?: string
  authBusy?: boolean
  authError?: string
  onLogout?: () => void
  onSignIn?: () => void
  onUseSession?: () => void
  onCancel?: () => void
  onError?: (message: string) => void
  onPosted: (created?: Comment | Entry) => Promise<void> | void
}

export function Composer({
  query,
  metadata,
  target,
  login = null,
  locked = false,
  embed = false,
  threadUrl,
  loginUrl,
  authBusy = false,
  authError = '',
  onLogout,
  onSignIn,
  onUseSession,
  onCancel,
  onError,
  onPosted,
}: ComposerProps) {
  const messages = useCommentMessages()
  const language = useContext(CommentLanguage)
  const [body, setBody] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const [previewHtml, setPreviewHtml] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isReply = Boolean(target)
  const isAuthenticated = isReply || Boolean(login)
  const canWrite = isAuthenticated && !locked
  const label = isReply ? messages.writeReply : messages.writeComment
  const placeholder = locked ? messages.locked : !isAuthenticated ? messages.signInHint : label + '...'

  async function selectPreview(show: boolean) {
    setPreviewing(show)
    if (!show) return
    if (!body.trim() || !canWrite) {
      setPreviewHtml('')
      setPreviewLoading(false)
      return
    }
    setPreviewLoading(true)
    setError('')
    try {
      const r = await request<{html: string}>(query, {action: 'preview', body})
      setPreviewHtml(r.html)
    } catch (e) {
      const msg = (e as Error).message
      setPreviewHtml('')
      setError(msg)
      onError?.(msg)
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!canWrite || busy || !body.trim()) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{comment?: Comment | Entry}>(query, {
        action: isReply ? 'reply' : 'comment',
        target,
        body,
        metadata,
      })
      setBody('')
      setPreviewHtml('')
      setPreviewing(false)
      await onPosted(result.comment)
    } catch (e) {
      const msg = (e as Error).message
      setError(msg)
      onError?.(msg)
    } finally {
      setBusy(false)
    }
  }

  const displayedError = error || authError

  return (
    <form onSubmit={e => void handleSubmit(e)}>
      <ComposerTabs
        label={label}
        writeLabel={messages.write}
        previewLabel={messages.preview}
        value={body}
        onChange={setBody}
        placeholder={placeholder}
        disabled={busy}
        canWrite={canWrite}
        focusOnMount={isReply}
        previewing={previewing}
        onPreviewChange={selectPreview}
        hint={
          <LinkButton
            href={MARKDOWN_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            variant="invisible"
            size="small"
            leadingVisual={MarkdownIcon}
            className={styles.hintLink}
          >
            {messages.markdown}
          </LinkButton>
        }
        preview={
          previewLoading ? (
            <p className={styles.previewPlaceholder}>{messages.rendering}</p>
          ) : previewHtml ? (
            <SafeHtml html={previewHtml} className="markdown-body" />
          ) : (
            <p className={styles.previewPlaceholder}>{messages.emptyPreview}</p>
          )
        }
      />

      <div className={styles.formActions}>
        {displayedError && (
          <p className={styles.errorText} role="alert">
            {displayedError}
          </p>
        )}

        {!isReply && embed && threadUrl && (
          <div className={styles.embedMeta}>
            {!isAuthenticated && onUseSession && (
              <>
                <button type="button" className={styles.embedAction} disabled={authBusy} onClick={onUseSession}>
                  {messages.useSession}
                </button>
                <span aria-hidden="true">·</span>
              </>
            )}
            <a className={styles.embedLink} href={threadUrl} target="_blank" rel="noreferrer">
              {messages.continueThread}
            </a>
          </div>
        )}

        {isReply ? (
          <>
            <Button type="button" disabled={busy} onClick={onCancel}>
              {messages.cancel}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !body.trim()}>
              {busy ? messages.replying : messages.reply}
            </Button>
          </>
        ) : isAuthenticated ? (
          <>
            {onLogout && (
              <Button
                type="button"
                variant="invisible"
                leadingVisual={SignOutIcon}
                disabled={busy || authBusy}
                onClick={onLogout}
              >
                {messages.signOut}
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={busy || !body.trim() || locked}>
              {busy ? messages.commenting : messages.comment}
            </Button>
          </>
        ) : (
          <>
            {embed && onSignIn ? (
              <Button
                type="button"
                variant="primary"
                leadingVisual={MarkGithubIcon}
                disabled={authBusy}
                onClick={onSignIn}
              >
                {messages.signIn}
              </Button>
            ) : (
              <LinkButton
                href={loginUrl ?? '/auth/login?' + localizedQuery(query, language)}
                target={embed ? '_blank' : '_self'}
                rel="noreferrer"
                variant="primary"
                leadingVisual={MarkGithubIcon}
              >
                {messages.signIn}
              </LinkButton>
            )}
            <Button type="submit" variant="primary" disabled>
              {messages.comment}
            </Button>
          </>
        )}
      </div>
    </form>
  )
}
