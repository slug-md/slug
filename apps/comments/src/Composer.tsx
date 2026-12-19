import {type FormEvent, useEffect, useId, useRef, useState} from 'react'
import {flushSync} from 'react-dom'
import {Button, LinkButton, Textarea} from '@primer/react'
import {MarkGithubIcon, MarkdownIcon, SignOutIcon} from '@primer/octicons-react'
import clsx from 'clsx'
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
  authBusy = false,
  authError = '',
  onLogout,
  onSignIn,
  onUseSession,
  onCancel,
  onError,
  onPosted,
}: ComposerProps) {
  const [body, setBody] = useState('')
  const [activeTab, setActiveTab] = useState<'write' | 'preview'>('write')
  const [previewHtml, setPreviewHtml] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const editorRef = useRef<HTMLTextAreaElement>(null)
  const writeTabRef = useRef<HTMLButtonElement>(null)
  const previewTabRef = useRef<HTMLButtonElement>(null)
  const baseId = useId()
  const writeTabId = `${baseId}-write-tab`
  const previewTabId = `${baseId}-preview-tab`

  const isReply = Boolean(target)
  const isAuthenticated = isReply || Boolean(login)
  const canWrite = isAuthenticated && !locked
  const label = isReply ? 'Write a reply' : 'Write a comment'
  const placeholder = locked
    ? 'This discussion is locked'
    : !isAuthenticated
      ? 'Sign in to comment'
      : isReply
        ? 'Write a reply...'
        : 'Write a comment...'

  useEffect(() => {
    if (!isReply) return
    if (editorRef.current && !editorRef.current.closest('[hidden]')) {
      editorRef.current.focus()
    } else {
      previewTabRef.current?.focus()
    }
  }, [isReply])

  async function selectPreview() {
    setActiveTab('preview')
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

  function selectWrite() {
    flushSync(() => {
      setActiveTab('write')
    })
    if (canWrite) {
      editorRef.current?.focus()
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
      setActiveTab('write')
      await onPosted(result.comment)
    } catch (e) {
      const msg = (e as Error).message
      setError(msg)
      onError?.(msg)
    } finally {
      setBusy(false)
    }
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const next = event.currentTarget === writeTabRef.current ? previewTabRef.current : writeTabRef.current
      next?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      writeTabRef.current?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      previewTabRef.current?.focus()
    }
  }

  const displayedError = error || authError

  return (
    <form onSubmit={e => void handleSubmit(e)}>
      <div className={styles.tabs}>
        <div className={styles.tabNav}>
          <div role="tablist" aria-label={label} className={styles.tabList}>
            <button
              ref={writeTabRef}
              id={writeTabId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'write'}
              tabIndex={activeTab === 'write' ? 0 : -1}
              disabled={busy}
              className={styles.tab}
              onClick={selectWrite}
              onKeyDown={handleTabKeyDown}
            >
              Write
            </button>
            <button
              ref={previewTabRef}
              id={previewTabId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'preview'}
              tabIndex={activeTab === 'preview' ? 0 : -1}
              disabled={busy}
              className={styles.tab}
              onClick={() => void selectPreview()}
              onKeyDown={handleTabKeyDown}
            >
              Preview
            </button>
          </div>
        </div>

        <div role="tabpanel" aria-labelledby={writeTabId} hidden={activeTab !== 'write'}>
          <div className={styles.tabPanelInner}>
            <Textarea
              ref={editorRef}
              block
              rows={4}
              aria-label={label}
              placeholder={placeholder}
              value={body}
              disabled={!canWrite || busy}
              resize={canWrite ? 'vertical' : 'none'}
              className={styles.textarea}
              onChange={event => setBody(event.target.value)}
            />
            <div className={styles.hints}>
              <LinkButton
                href={MARKDOWN_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                variant="invisible"
                size="small"
                leadingVisual={MarkdownIcon}
                className={styles.hintLink}
              >
                Markdown is supported
              </LinkButton>
            </div>
          </div>
        </div>

        <div
          role="tabpanel"
          aria-labelledby={previewTabId}
          hidden={activeTab !== 'preview'}
          tabIndex={activeTab === 'preview' ? 0 : undefined}
        >
          <div className={styles.tabPanelInner}>
            <div className={clsx(styles.preview, 'markdown-body')}>
              {previewLoading ? (
                <p className={styles.previewPlaceholder}>Rendering preview...</p>
              ) : previewHtml ? (
                <SafeHtml html={previewHtml} className="markdown-body" />
              ) : (
                <p className={styles.previewPlaceholder}>Nothing to preview.</p>
              )}
            </div>
          </div>
        </div>
      </div>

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
                  Use my signed-in session
                </button>
                <span aria-hidden="true">·</span>
              </>
            )}
            <a className={styles.embedLink} href={threadUrl} target="_blank" rel="noreferrer">
              Continue on the thread page
            </a>
          </div>
        )}

        {isReply ? (
          <>
            <Button type="button" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !body.trim()}>
              {busy ? 'Replying...' : 'Reply'}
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
                Sign out
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={busy || !body.trim() || locked}>
              {busy ? 'Commenting...' : 'Comment'}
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
                Sign in with GitHub
              </Button>
            ) : (
              <LinkButton
                href={'/auth/login?' + query}
                target={embed ? '_blank' : '_self'}
                rel="noreferrer"
                variant="primary"
                leadingVisual={MarkGithubIcon}
              >
                Sign in with GitHub
              </LinkButton>
            )}
            <Button type="submit" variant="primary" disabled>
              Comment
            </Button>
          </>
        )}
      </div>
    </form>
  )
}
