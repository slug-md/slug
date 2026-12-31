import {createSignal, createUniqueId, For, onSettled, Show} from 'solid-js'
import {BookmarkFillIcon, BookmarkIcon, ListUnorderedIcon} from './controls/Icons'
import {Button, TextInput} from './controls/Fields'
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

export function ListForm(props: FormProps) {
  const input = createUniqueId()
  const [name, setName] = createSignal(() => props.initial ?? '')
  let field!: HTMLInputElement
  // The inline editor replaces the button that opened it. The dialog
  // handles its own focus, including while list details are loading.
  onSettled(() => {
    if (props.onCancel) field.focus()
  })
  return (
    <form
      class={styles.form}
      onSubmit={async event => {
        event.preventDefault()
        if (props.busy || !name().trim()) return
        if (await props.onSubmit(name())) setName('')
      }}
    >
      <label for={input}>{props.initial ? 'List name' : 'New list name'}</label>
      <TextInput
        block
        ref={element => (field = element)}
        id={input}
        required
        value={name()}
        readonly={props.busy}
        onInput={event => setName(event.currentTarget.value)}
      />
      <div class={styles.controls}>
        <Button type="submit" disabled={props.busy || !name().trim()}>
          {props.initial ? 'Save name' : 'Create list'}
        </Button>
        {props.onCancel && (
          <Button type="button" variant="invisible" disabled={props.busy} onClick={props.onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

export function BookmarkButton(props: {entry: Target; onChange?: () => void}) {
  const ready = useHydrated()
  const [saved, setSaved] = createSignal(() => !!props.entry.bookmarked)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const [message, setMessage] = createSignal('')
  const [details, setDetails] = createSignal<BookmarkDetails>()
  const heading = createUniqueId()
  let dialog!: HTMLDialogElement
  let changed = false

  async function toggle() {
    if (busy()) return
    setBusy(true)
    setError('')
    const {kind, id} = props.entry
    const next = !saved()
    try {
      await request('/api/bookmarks', {action: 'save', kind, id, saved: next})
      setSaved(next)
      setMessage(next ? 'Saved to Bookmarks.' : 'Bookmark removed.')
      props.onChange?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function openLists() {
    if (busy()) return
    setError('')
    setBusy(true)
    setDetails(undefined)
    dialog.showModal()
    const {kind, id} = props.entry
    try {
      const item = await request<BookmarkDetails>('/api/bookmarks/item?' + new URLSearchParams({kind, id}))
      if (!dialog.open) return
      if (!item.saved) {
        dialog.close()
        setSaved(false)
        props.onChange?.()
      } else setDetails(item)
    } catch (e) {
      if (dialog.open) setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function update(action: {listId: string; included: boolean} | {name: string}) {
    const current = details()
    if (busy() || !current) return
    setBusy(true)
    setError('')
    const {kind, id} = props.entry
    try {
      if ('name' in action) {
        const {listId} = await request<{listId: string}>('/api/bookmarks', {action: 'create', kind, id, ...action})
        const list = {id: listId, name: action.name.trim().normalize('NFC'), count: 1}
        setDetails({...current, lists: [...current.lists, list], listIds: [...current.listIds, listId]})
      } else {
        await request('/api/bookmarks', {action: 'membership', kind, id, ...action})
        const listIds = action.included
          ? [...current.listIds, action.listId]
          : current.listIds.filter(value => value !== action.listId)
        setDetails({...current, listIds})
      }
      if (dialog.open) changed = true
      else props.onChange?.()
      return true
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class={styles.save}>
      <Button
        type="button"
        variant="invisible"
        size="small"
        leadingVisual={saved() ? BookmarkFillIcon : BookmarkIcon}
        aria-label={(saved() ? 'Remove bookmark for ' : 'Save ') + props.entry.title}
        aria-disabled={busy() ? 'true' : undefined}
        disabled={!ready()}
        onClick={toggle}
      >
        {saved() ? 'Saved' : 'Save'}
      </Button>
      <Show when={saved()}>
        <Button
          type="button"
          variant="invisible"
          size="small"
          leadingVisual={ListUnorderedIcon}
          aria-label={'Reading lists for ' + props.entry.title}
          aria-haspopup="dialog"
          aria-disabled={busy() ? 'true' : undefined}
          disabled={!ready()}
          onClick={openLists}
        >
          Lists
        </Button>
        <dialog
          ref={element => (dialog = element)}
          aria-labelledby={heading}
          aria-describedby={heading + '-title'}
          class={styles.dialog}
          onClose={() => {
            setError('')
            setDetails(undefined)
            if (changed) props.onChange?.()
            changed = false
          }}
        >
          <h2 id={heading}>Reading lists</h2>
          <p id={heading + '-title'}>{props.entry.title}</p>
          <Show when={details()} fallback={busy() && <p role="status">Loading lists…</p>}>
            {item => (
              <>
                <Show when={item().lists.length > 0}>
                  <fieldset class={styles.options}>
                    <legend>Save to</legend>
                    <For each={item().lists}>
                      {list => (
                        <label>
                          <input
                            type="checkbox"
                            checked={item().listIds.includes(list.id)}
                            aria-disabled={busy() ? 'true' : undefined}
                            onChange={event => {
                              // Keep the last saved value until the server confirms the change.
                              const included = event.currentTarget.checked
                              event.currentTarget.checked = item().listIds.includes(list.id)
                              void update({listId: list.id, included})
                            }}
                          />
                          {list.name}
                        </label>
                      )}
                    </For>
                  </fieldset>
                </Show>
                <ListForm busy={busy()} onSubmit={name => update({name})} />
                <p class={community.hint}>Removing this bookmark removes it from every list.</p>
              </>
            )}
          </Show>
          {error() && <p role="alert">{error()}</p>}
          <footer class={styles.done}>
            <Button type="button" variant="primary" disabled={busy() && !!details()} onClick={() => dialog.close()}>
              Done
            </Button>
          </footer>
        </dialog>
      </Show>
      <span role="status" class={community.visuallyHidden}>
        {message()}
      </span>
      {error() && (
        <span class={styles.error} role="alert">
          {error()}
        </span>
      )}
    </div>
  )
}
