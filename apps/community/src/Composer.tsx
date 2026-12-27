import {Button, TextInput, Textarea} from '@primer/react'
import {MarkdownIcon} from '@primer/octicons-react'
import {useState, type FormEvent} from 'react'
import {postUrl} from './urls'
import {request} from './api'
import type {Reply} from './model'
import {Markdown} from './Markdown'
import {useHydrated} from './shared'
import styles from './Community.module.css'

interface Props {
  url: string
  onComment?: (comment: Reply) => void
}

export function Composer({url, onComment}: Props) {
  const ready = useHydrated()
  const comment = !!onComment
  const [preview, setPreview] = useState(false)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      if (!onComment) {
        const {id} = await request<{id: string}>(url, {title: fields.get('title'), topic: fields.get('topic'), body})
        location.replace(postUrl(id, String(fields.get('title'))))
        return
      }
      const result = await request<Reply>(url, {action: 'comment', body})
      setPreview(false)
      setBody('')
      onComment(result)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className={styles.composer}
      method="post"
      action={url}
      aria-label={comment ? 'Add a comment' : 'New post'}
      onSubmit={submit}
    >
      {!comment && (
        <>
          <div>
            <label className={styles.label} htmlFor="title">
              Title *
            </label>
            <TextInput
              id="title"
              name="title"
              disabled={!ready}
              block
              required
              maxLength={160}
              placeholder="What would you like to discuss?"
            />
          </div>
          <div>
            <label className={styles.label} htmlFor="topic">
              Topic <span>(optional)</span>
            </label>
            <TextInput
              id="topic"
              name="topic"
              disabled={!ready}
              block
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby="topic-hint"
              maxLength={30}
              pattern="[a-zA-Z0-9\-]{1,30}"
              placeholder="e.g. show-and-tell"
            />
            <p className={styles.hint} id="topic-hint">
              Use letters, numbers and hyphens, up to 30 characters.
            </p>
          </div>
        </>
      )}
      <div>
        <div className={styles.row}>
          <label className={styles.label} htmlFor="body">
            {comment ? 'Add a comment' : 'Post'} *
          </label>
          <Button
            type="button"
            size="small"
            disabled={!ready}
            aria-pressed={preview}
            onClick={() => setPreview(!preview)}
          >
            {preview ? 'Write' : 'Preview'}
          </Button>
        </div>
        <div className={styles.editor} hidden={preview}>
          <Textarea
            block
            id="body"
            name="body"
            disabled={!ready}
            rows={comment ? 5 : 13}
            maxLength={comment ? 8000 : 32000}
            required={!preview}
            value={body}
            onChange={event => setBody(event.currentTarget.value)}
            placeholder={comment ? 'Join the conversation…' : 'Write your post in Markdown…'}
            aria-describedby="body-hint"
          />
        </div>
        {preview && (
          <div className={styles.preview}>
            {body.trim() ? <Markdown text={body} /> : <p>Nothing to preview yet.</p>}
          </div>
        )}
        <p id="body-hint" className={styles.hint}>
          <MarkdownIcon /> Markdown supported
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={styles.submit}>
        {!comment && <a href="/">Cancel</a>}
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {busy ? 'Posting…' : comment ? 'Comment' : 'Publish post'}
        </Button>
      </div>
    </form>
  )
}
