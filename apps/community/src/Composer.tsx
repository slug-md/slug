import {Button, TextInput, Textarea} from '@primer/react'
import {MarkdownIcon} from '@primer/octicons-react'
import {ComposerTabs} from '@slug/comment-ui/ComposerTabs'
import {useEffect, useId, useRef, useState, type FormEvent} from 'react'
import type {Reply, Thread} from './model'
import {Markdown} from './Markdown'
import {useHydrated} from './shared'
import styles from './Community.module.css'

export interface Draft {
  title: string
  topic: string
  body: string
}

type Props = {
  url: string
  onSubmit: (draft: Draft) => Promise<void>
  onCancel?: () => void
} & (
  | {kind: 'post'; original?: Thread['post']; defaultTopic?: string}
  | {kind: 'comment'; original?: Reply}
  | {kind: 'reply'; login: string}
)

function labels(props: Props) {
  if (props.kind === 'reply') return {action: 'Reply to @' + props.login, submitLabel: 'Post reply'}
  if (props.original) return {action: props.kind === 'post' ? 'Edit post' : 'Edit comment', submitLabel: 'Save changes'}
  return props.kind === 'post'
    ? {action: 'New post', submitLabel: 'Publish post'}
    : {action: 'Add a comment', submitLabel: 'Comment'}
}

export function Composer(props: Props) {
  const ready = useHydrated()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const post = props.kind === 'post'
  const original = props.kind === 'reply' ? undefined : props.original
  const [preview, setPreview] = useState(false)
  const [body, setBody] = useState(original?.body ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const {action, submitLabel} = labels(props)
  const inline = !!props.onCancel
  const rendered = body.trim() ? <Markdown text={body} /> : <p>Nothing to preview yet.</p>

  useEffect(() => {
    if (inline) form.current?.querySelector<HTMLElement>('input, textarea')?.focus()
  }, [inline])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || busy) return
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      await props.onSubmit({
        title: String(fields.get('title') ?? '').trim(),
        topic: String(fields.get('topic') ?? '')
          .trim()
          .toLowerCase(),
        body: body.trim(),
      })
      if (!inline && !post) {
        setPreview(false)
        setBody('')
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form ref={form} className={styles.composer} method="post" action={props.url} aria-label={action} onSubmit={submit}>
      {props.kind === 'post' ? (
        <>
          <div>
            <label className={styles.label} htmlFor={id + '-title'}>
              Title *
            </label>
            <TextInput
              id={id + '-title'}
              name="title"
              defaultValue={props.original?.title}
              disabled={!ready || busy}
              block
              required
              maxLength={160}
              placeholder="What would you like to discuss?"
            />
          </div>
          <div>
            <label className={styles.label} htmlFor={id + '-topic'}>
              Topic <span>(optional)</span>
            </label>
            <TextInput
              id={id + '-topic'}
              name="topic"
              defaultValue={props.original?.topic ?? props.defaultTopic ?? ''}
              disabled={!ready || busy}
              block
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={id + '-topic-hint'}
              maxLength={30}
              pattern="[a-zA-Z0-9\-]{1,30}"
              placeholder="e.g. show-and-tell"
            />
            <p className={styles.hint} id={id + '-topic-hint'}>
              Use letters, numbers and hyphens, up to 30 characters.
            </p>
          </div>
          <div>
            <div className={styles.row}>
              <label className={styles.label} htmlFor={id + '-body'}>
                Post *
              </label>
              <Button
                type="button"
                size="small"
                disabled={!ready || busy}
                aria-pressed={preview}
                onClick={() => setPreview(!preview)}
              >
                {preview ? 'Write' : 'Preview'}
              </Button>
            </div>
            <div className={styles.editor} hidden={preview}>
              <Textarea
                block
                id={id + '-body'}
                name="body"
                disabled={!ready || busy}
                rows={13}
                maxLength={32000}
                required={!preview}
                value={body}
                onChange={event => setBody(event.currentTarget.value)}
                placeholder="Write your post in Markdown…"
                aria-describedby={id + '-body-hint'}
              />
            </div>
            {preview && <div className={styles.preview}>{rendered}</div>}
            <p id={id + '-body-hint'} className={styles.hint}>
              <MarkdownIcon /> Markdown supported
            </p>
          </div>
        </>
      ) : (
        <div>
          <label className={styles.label} htmlFor={id + '-body'}>
            {action} *
          </label>
          <ComposerTabs
            id={id + '-body'}
            label={action}
            writeLabel="Write"
            previewLabel="Preview"
            value={body}
            onChange={setBody}
            placeholder="Join the conversation…"
            disabled={!ready || busy}
            maxLength={8000}
            required
            previewing={preview}
            onPreviewChange={setPreview}
            preview={rendered}
            hint={
              <>
                <MarkdownIcon /> Markdown supported
              </>
            }
          />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className={styles.submit}>
        {props.onCancel ? (
          <Button type="button" disabled={busy} onClick={props.onCancel}>
            Cancel
          </Button>
        ) : (
          post && <a href="/">Cancel</a>
        )}
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {busy ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
