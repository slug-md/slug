import {Button, TextInput, Textarea} from './controls/Fields'
import {MarkdownIcon} from './controls/Icons'
import {ComposerTabs} from './controls/ComposerTabs'
import {createEffect, createMemo, createUniqueId, createSignal} from 'solid-js'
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

export function Composer(props: Props) {
  const ready = useHydrated()
  const id = createUniqueId()
  let form!: HTMLFormElement
  const [preview, setPreview] = createSignal(false)
  // Once the author starts typing, changes to the original must not overwrite the draft.
  const [draft, setBody] = createSignal<string>()
  const body = () => draft() ?? (props.kind === 'reply' ? '' : (props.original?.body ?? ''))
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const labels = createMemo(() => {
    if (props.kind === 'reply') return {action: 'Reply to @' + props.login, submitLabel: 'Post reply'}
    if (props.original)
      return {action: props.kind === 'post' ? 'Edit post' : 'Edit comment', submitLabel: 'Save changes'}
    return props.kind === 'post'
      ? {action: 'New post', submitLabel: 'Publish post'}
      : {action: 'Add a comment', submitLabel: 'Comment'}
  })
  const rendered = () => (body().trim() ? <Markdown text={body()} /> : <p>Nothing to preview yet.</p>)

  createEffect(
    () => ready() && !!props.onCancel,
    enabled => {
      if (enabled) form.querySelector<HTMLElement>('input, textarea')?.focus()
    },
  )

  async function submit(event: SubmitEvent & {currentTarget: HTMLFormElement}) {
    event.preventDefault()
    if (!ready() || busy()) return
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      await props.onSubmit({
        title: String(fields.get('title') ?? '').trim(),
        topic: String(fields.get('topic') ?? '')
          .trim()
          .toLowerCase(),
        body: body().trim(),
      })
      if (!props.onCancel && props.kind !== 'post') {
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
    <form
      ref={node => (form = node)}
      class={styles.composer}
      method="post"
      action={props.url}
      aria-label={labels().action}
      onSubmit={submit}
    >
      {props.kind === 'post' ? (
        <>
          <div>
            <label class={styles.label} for={id + '-title'}>
              Title *
            </label>
            <TextInput
              id={id + '-title'}
              name="title"
              defaultValue={props.original?.title}
              disabled={!ready() || busy()}
              block
              required
              maxlength={160}
              placeholder="What would you like to discuss?"
            />
          </div>
          <div>
            <label class={styles.label} for={id + '-topic'}>
              Topic <span>(optional)</span>
            </label>
            <TextInput
              id={id + '-topic'}
              name="topic"
              defaultValue={props.original?.topic ?? props.defaultTopic ?? ''}
              disabled={!ready() || busy()}
              block
              autocapitalize="none"
              autocorrect="off"
              spellcheck="false"
              aria-describedby={id + '-topic-hint'}
              maxlength={30}
              pattern="[a-zA-Z0-9\-]{1,30}"
              placeholder="e.g. show-and-tell"
            />
            <p class={styles.hint} id={id + '-topic-hint'}>
              Use letters, numbers and hyphens, up to 30 characters.
            </p>
          </div>
          <div>
            <div class={styles.row}>
              <label class={styles.label} for={id + '-body'}>
                Post *
              </label>
              <Button
                type="button"
                size="small"
                disabled={!ready() || busy()}
                aria-pressed={preview() ? 'true' : 'false'}
                onClick={() => setPreview(!preview())}
              >
                {preview() ? 'Write' : 'Preview'}
              </Button>
            </div>
            <div class={styles.editor} hidden={preview()}>
              <Textarea
                block
                id={id + '-body'}
                name="body"
                disabled={!ready() || busy()}
                rows={13}
                maxlength={32000}
                required={!preview()}
                value={body()}
                onInput={event => setBody(event.currentTarget.value)}
                placeholder="Write your post in Markdown…"
                aria-describedby={id + '-body-hint'}
              />
            </div>
            {preview() && <div class={styles.preview}>{rendered()}</div>}
            <p id={id + '-body-hint'} class={styles.hint}>
              <MarkdownIcon /> Markdown supported
            </p>
          </div>
        </>
      ) : (
        <div>
          <label class={styles.label} for={id + '-body'}>
            {labels().action} *
          </label>
          <ComposerTabs
            id={id + '-body'}
            label={labels().action}
            value={body()}
            onChange={setBody}
            disabled={!ready() || busy()}
            previewing={preview()}
            onPreviewChange={setPreview}
            preview={rendered()}
            hint={
              <>
                <MarkdownIcon /> Markdown supported
              </>
            }
          />
        </div>
      )}
      {error() && <p role="alert">{error()}</p>}
      <div class={styles.submit}>
        {props.onCancel ? (
          <Button type="button" disabled={busy()} onClick={props.onCancel}>
            Cancel
          </Button>
        ) : (
          props.kind === 'post' && <a href="/">Cancel</a>
        )}
        <Button type="submit" variant="primary" disabled={!ready() || busy()}>
          {busy() ? 'Saving…' : labels().submitLabel}
        </Button>
      </div>
    </form>
  )
}
