import {useEffect, useId, useRef, useState} from 'react'
import {BookmarkFillIcon, BookmarkIcon, ListUnorderedIcon} from '@primer/octicons-react'
import {Button, TextInput} from '@primer/react'
import {request} from './api'
import type {BookmarkDetails, FeedEntry} from './model'
import {useHydrated} from './shared'
import community from './Community.module.css'
import styles from './Bookmarks.module.css'

type Target = Pick<FeedEntry, 'kind' | 'id' | 'title' | 'bookmarked'>

interface FormProps {
  initial?: string
  busy: boolean
  onSubmit: (name: string) => Promise<boolean | undefined>
  onCancel?: () => void
}

export function ListForm({initial, busy, onSubmit, onCancel}: FormProps) {
  const input = useId()
  const field = useRef<HTMLInputElement>(null)
  const inline = !!onCancel
  // The inline editor replaces the button that opened it. The dialog
  // handles its own focus, including while list details are loading.
  useEffect(() => {
    if (inline) field.current?.focus()
  }, [inline])
  const [name, setName] = useState(initial ?? '')
  return (
    <form
      className={styles.form}
      onSubmit={async event => {
        event.preventDefault()
        if (busy || !name.trim()) return
        if (await onSubmit(name)) setName('')
      }}
    >
      <label htmlFor={input}>{initial ? 'List name' : 'New list name'}</label>
      <TextInput
        block
        ref={field}
        id={input}
        required
        value={name}
        readOnly={busy}
        onChange={event => setName(event.target.value)}
      />
      <div className={styles.controls}>
        <Button type="submit" disabled={busy || !name.trim()}>
          {initial ? 'Save name' : 'Create list'}
        </Button>
        {onCancel && (
          <Button type="button" variant="invisible" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

export function BookmarkButton({entry, onChange}: {entry: Target; onChange?: () => void}) {
  const {kind, id, title} = entry
  const ready = useHydrated()
  const [saved, setSaved] = useState(!!entry.bookmarked)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const changed = useRef(false)
  const [details, setDetails] = useState<BookmarkDetails>()

  async function toggle() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await request('/api/bookmarks', {action: 'save', kind, id, saved: !saved})
      setSaved(!saved)
      setMessage(saved ? 'Bookmark removed.' : 'Saved to Bookmarks.')
      onChange?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function openLists() {
    if (busy) return
    setError('')
    setBusy(true)
    setDetails(undefined)
    dialog.current?.showModal()
    try {
      const item = await request<BookmarkDetails>('/api/bookmarks/item?' + new URLSearchParams({kind, id}))
      if (!dialog.current?.open) return
      if (!item.saved) {
        dialog.current?.close()
        setSaved(false)
        onChange?.()
      } else setDetails(item)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function update(action: {listId: string; included: boolean} | {name: string}) {
    if (busy || !details) return
    setBusy(true)
    setError('')
    try {
      if ('name' in action) {
        const {listId} = await request<{listId: string}>('/api/bookmarks', {action: 'create', kind, id, ...action})
        const list = {id: listId, name: action.name.trim().normalize('NFC'), count: 1}
        setDetails({...details, lists: [...details.lists, list], listIds: [...details.listIds, listId]})
      } else {
        await request('/api/bookmarks', {action: 'membership', kind, id, ...action})
        const listIds = action.included
          ? [...details.listIds, action.listId]
          : details.listIds.filter(value => value !== action.listId)
        setDetails({...details, listIds})
      }
      if (dialog.current?.open) changed.current = true
      else onChange?.()
      return true
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.save}>
      <Button
        type="button"
        variant="invisible"
        size="small"
        leadingVisual={saved ? BookmarkFillIcon : BookmarkIcon}
        aria-label={(saved ? 'Remove bookmark for ' : 'Save ') + title}
        aria-disabled={busy || undefined}
        disabled={!ready}
        onClick={toggle}
      >
        {saved ? 'Saved' : 'Save'}
      </Button>
      {saved && (
        <>
          <Button
            type="button"
            variant="invisible"
            size="small"
            leadingVisual={ListUnorderedIcon}
            aria-label={'Reading lists for ' + title}
            aria-haspopup="dialog"
            aria-disabled={busy || undefined}
            disabled={!ready}
            onClick={openLists}
          >
            Lists
          </Button>
          <dialog
            ref={dialog}
            aria-labelledby={heading}
            aria-describedby={heading + '-title'}
            className={styles.dialog}
            onClose={() => {
              setError('')
              setDetails(undefined)
              if (changed.current) onChange?.()
              changed.current = false
            }}
          >
            <h2 id={heading}>Reading lists</h2>
            <p id={heading + '-title'}>{title}</p>
            {details ? (
              <>
                {details.lists.length > 0 && (
                  <fieldset className={styles.options}>
                    <legend>Save to</legend>
                    {details.lists.map(list => (
                      <label key={list.id}>
                        <input
                          type="checkbox"
                          checked={details.listIds.includes(list.id)}
                          aria-disabled={busy || undefined}
                          onChange={event => update({listId: list.id, included: event.target.checked})}
                        />
                        {list.name}
                      </label>
                    ))}
                  </fieldset>
                )}
                <ListForm busy={busy} onSubmit={name => update({name})} />
                <p className={community.hint}>Removing this bookmark removes it from every list.</p>
              </>
            ) : (
              busy && <p role="status">Loading lists…</p>
            )}
            {error && <p role="alert">{error}</p>}
            <footer className={styles.done}>
              <Button
                type="button"
                variant="primary"
                disabled={busy && !!details}
                onClick={() => dialog.current?.close()}
              >
                Done
              </Button>
            </footer>
          </dialog>
        </>
      )}
      <span role="status" className={community.visuallyHidden}>
        {message}
      </span>
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
