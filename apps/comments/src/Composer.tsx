import {createEffect, createSignal, createUniqueId, flush} from 'solid-js'
import {localizedQuery, useCommentLanguage, useCommentMessages} from './i18n'
import {Button, LinkButton} from './Button'
import {Icon} from './Icon'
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
  active?: boolean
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

export function Composer(props: ComposerProps) {
  const messages = useCommentMessages()
  const language = useCommentLanguage()
  const [body, setBody] = createSignal('')
  const [preview, setPreview] = createSignal(false)
  const [previewHtml, setPreviewHtml] = createSignal('')
  const [previewLoading, setPreviewLoading] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')

  let editor!: HTMLTextAreaElement
  let writeTab!: HTMLButtonElement
  let previewTab!: HTMLButtonElement
  let previewRequest = 0
  const id = createUniqueId()

  const isReply = () => Boolean(props.target)
  const isAuthenticated = () => isReply() || Boolean(props.login)
  const canWrite = () => isAuthenticated() && !props.locked
  const label = () => (isReply() ? messages().writeReply : messages().writeComment)
  const placeholder = () =>
    props.locked ? messages().locked : !isAuthenticated() ? messages().signInHint : label() + '...'
  const displayedError = () => error() || props.authError
  function submitLabel() {
    if (isReply()) return busy() ? messages().replying : messages().reply
    return busy() ? messages().commenting : messages().comment
  }

  createEffect(
    () => isReply() && (props.active ?? true),
    active => {
      if (active) {
        if (preview()) previewTab.focus()
        else editor.focus()
      }
    },
  )

  function reportError(e: unknown) {
    const message = (e as Error).message
    setError(message)
    props.onError?.(message)
  }

  async function selectPreview() {
    const current = ++previewRequest
    setPreview(true)
    setPreviewHtml('')
    if (!body().trim() || !canWrite()) {
      setPreviewLoading(false)
      return
    }
    setPreviewLoading(true)
    setError('')
    try {
      const result = await request<{html: string}>(props.query, {action: 'preview', body: body()})
      if (current === previewRequest) setPreviewHtml(result.html)
    } catch (e) {
      if (current === previewRequest) reportError(e)
    } finally {
      if (current === previewRequest) setPreviewLoading(false)
    }
  }

  function selectWrite() {
    // Ignore any in-flight preview of the previous draft.
    previewRequest++
    setPreview(false)
    setPreviewLoading(false)
    if (canWrite()) {
      flush()
      editor.focus()
    }
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (!canWrite() || busy() || !body().trim()) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{comment?: Comment | Entry}>(props.query, {
        action: isReply() ? 'reply' : 'comment',
        target: props.target,
        body: body(),
        metadata: props.metadata,
      })
      previewRequest++
      setPreviewLoading(false)
      setBody('')
      setPreviewHtml('')
      setPreview(false)
      await props.onPosted(result.comment)
    } catch (e) {
      reportError(e)
    } finally {
      setBusy(false)
    }
  }

  function handleTabKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const next = event.currentTarget === writeTab ? previewTab : writeTab
      next.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      writeTab.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      previewTab.focus()
    }
  }

  return (
    <form onSubmit={event => void handleSubmit(event)}>
      <div class={styles.tabs}>
        <div class={styles.tabNav}>
          <div role="tablist" aria-label={label()} class={styles.tabList}>
            <button
              ref={element => {
                writeTab = element
              }}
              id={`${id}-write-tab`}
              type="button"
              role="tab"
              aria-controls={`${id}-write`}
              aria-selected={preview() ? 'false' : 'true'}
              tabindex={preview() ? -1 : 0}
              disabled={busy()}
              class={styles.tab}
              onClick={selectWrite}
              onKeyDown={handleTabKeyDown}
            >
              {messages().write}
            </button>
            <button
              ref={element => {
                previewTab = element
              }}
              id={`${id}-preview-tab`}
              type="button"
              role="tab"
              aria-controls={`${id}-preview`}
              aria-selected={preview() ? 'true' : 'false'}
              tabindex={preview() ? 0 : -1}
              disabled={busy()}
              class={styles.tab}
              onClick={() => void selectPreview()}
              onKeyDown={handleTabKeyDown}
            >
              {messages().preview}
            </button>
          </div>
        </div>

        <div id={`${id}-write`} role="tabpanel" aria-labelledby={`${id}-write-tab`} hidden={preview()}>
          <div class={styles.tabPanelInner}>
            <textarea
              ref={element => {
                editor = element
              }}
              rows={4}
              aria-label={label()}
              aria-describedby={displayedError() ? `${id}-error` : undefined}
              placeholder={placeholder()}
              value={body()}
              disabled={!canWrite() || busy()}
              class={styles.textarea}
              onInput={event => setBody(event.currentTarget.value)}
            />
            <div class={styles.hints}>
              <LinkButton
                href={MARKDOWN_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                variant="invisible"
                size="small"
                class={styles.hintLink}
              >
                <Icon name="markdown" />
                {messages().markdown}
              </LinkButton>
            </div>
          </div>
        </div>

        <div
          id={`${id}-preview`}
          role="tabpanel"
          aria-labelledby={`${id}-preview-tab`}
          hidden={!preview()}
          tabindex={preview() ? 0 : undefined}
        >
          <div class={styles.tabPanelInner}>
            <div class={clsx(styles.preview, 'markdown-body')}>
              {previewLoading() ? (
                <p class={styles.previewPlaceholder}>{messages().rendering}</p>
              ) : previewHtml() ? (
                <SafeHtml html={previewHtml()} preview />
              ) : (
                <p class={styles.previewPlaceholder}>{messages().emptyPreview}</p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div class={styles.formActions}>
        {displayedError() && (
          <p id={`${id}-error`} class={styles.errorText} role="alert">
            {displayedError()}
          </p>
        )}

        {!isReply() && props.embed && props.threadUrl && (
          <div class={styles.embedMeta}>
            {!isAuthenticated() && props.onUseSession && (
              <>
                <button
                  type="button"
                  class={styles.embedAction}
                  disabled={props.authBusy}
                  onClick={() => props.onUseSession?.()}
                >
                  {messages().useSession}
                </button>
                <span aria-hidden="true">·</span>
              </>
            )}
            <a class={styles.embedLink} href={props.threadUrl} target="_blank" rel="noreferrer">
              {messages().continueThread}
            </a>
          </div>
        )}

        {isReply() ? (
          <Button disabled={busy()} onClick={props.onCancel}>
            {messages().cancel}
          </Button>
        ) : isAuthenticated() ? (
          props.onLogout && (
            <Button variant="invisible" disabled={busy() || props.authBusy} onClick={props.onLogout}>
              <Icon name="sign-out" />
              {messages().signOut}
            </Button>
          )
        ) : props.embed && props.onSignIn ? (
          <Button variant="primary" disabled={props.authBusy} onClick={props.onSignIn}>
            <Icon name="mark-github" />
            {messages().signIn}
          </Button>
        ) : (
          <LinkButton
            href={props.loginUrl ?? '/auth/login?' + localizedQuery(props.query, language())}
            target={props.embed ? '_blank' : '_self'}
            rel="noreferrer"
            variant="primary"
          >
            <Icon name="mark-github" />
            {messages().signIn}
          </LinkButton>
        )}
        <Button type="submit" variant="primary" disabled={!canWrite() || busy() || !body().trim()}>
          {submitLabel()}
        </Button>
      </div>
    </form>
  )
}
