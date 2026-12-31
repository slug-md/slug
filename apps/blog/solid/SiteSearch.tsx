import {createEffect, createMemo, createSignal, For, onSettled, Show} from 'solid-js'
import {getMessages} from '../src/lib/i18n'
import {useLanguage} from './Language'
import {SearchControls, SearchExcerpt} from './SearchControls'
import {Icon} from './Icon'
import {usePagefind} from './usePagefind'
import styles from '../src/components/DocumentSearch.module.css'
import site from '../src/components/SiteSearch.module.css'
import controls from './Search.module.css'

interface DocumentSearchProps {
  basePath: string
  section?: string
  pageCount?: number
  title?: string
  folders?: {label: string; value: string; count: number}[]
  onClose?: () => void
}

export function DocumentSearch(props: DocumentSearchProps) {
  const ui = useLanguage()
  const [query, setQuery] = createSignal('')
  const [folder, setFolder] = createSignal('')
  const label = () => (props.title ? ui.messages.search.label(props.title) : ui.messages.search.site)
  const options = createMemo(() =>
    props.folders?.length
      ? [{value: '', label: ui.messages.filters.all, count: props.pageCount ?? 0}, ...props.folders]
      : [],
  )
  const search = usePagefind(() => ({
    basePath: props.basePath,
    section: props.section,
    query: query(),
    folder: folder(),
    includeSections: true,
    countFilters: props.folders?.length && query().trim() ? ['folder'] : undefined,
  }))
  const counts = () =>
    !query().trim()
      ? new Map(options().map(item => [item.value, item.count]))
      : search.loading
        ? undefined
        : search.response?.filterCounts?.folder
  const status = () =>
    search.loading
      ? ui.messages.search.loading
      : search.retry
        ? ui.messages.search.error
        : search.response
          ? ui.messages.search.count(search.response.count)
          : ''
  let form!: HTMLFormElement
  let submitted = false
  function follow() {
    form.querySelector('a')?.click()
  }

  // Enter may arrive while the index is loading. Never follow a stale result.
  createEffect(
    () => search.loading,
    loading => {
      if (!loading && submitted) {
        submitted = false
        follow()
      }
    },
  )

  function clear() {
    submitted = false
    setQuery('')
    setFolder('')
  }

  function moveFocus(event: KeyboardEvent) {
    if (search.loading || event.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    const target = event.currentTarget as HTMLElement
    const down = event.key === 'ArrowDown'
    const items = Array.from(form.querySelectorAll<HTMLElement>('a, [data-more]'))
    if (!items.length || (!down && target instanceof HTMLInputElement)) return
    event.preventDefault()
    const next = items.indexOf(target) + (down ? 1 : -1)
    if (next < 0) form.querySelector('input')?.focus()
    else items[next]?.focus()
  }

  return (
    <Show when={ui.preference !== undefined}>
      <form
        ref={element => (form = element)}
        class={props.onClose ? styles.modal : styles.search}
        role="search"
        aria-label={label()}
        onSubmit={event => {
          event.preventDefault()
          if (search.loading) submitted = true
          else follow()
        }}
      >
        <SearchControls
          showIcon
          label={label()}
          query={query()}
          onQueryChange={value => {
            submitted = false
            setQuery(value)
          }}
          onInputFocus={search.preload}
          onInputKeyDown={moveFocus}
          menus={
            options().length
              ? [
                  {
                    label: ui.messages.filters.folder,
                    options: options(),
                    counts: counts(),
                    value: folder(),
                    onChange: value => {
                      submitted = false
                      setFolder(value)
                    },
                  },
                ]
              : []
          }
          status={status()}
          retry={search.retry}
          onClear={clear}
          onClose={props.onClose}
        />
        <Show when={search.response?.hits.length}>
          <div class={styles.results} aria-busy={search.loading ? 'true' : 'false'}>
            <For each={search.response?.hits}>
              {item => (
                <div class={styles.page} role="group" aria-label={item.title}>
                  <For each={item.matches}>
                    {(match, index) => (
                      <a class={styles.result} href={match.href} onKeyDown={moveFocus} onClick={props.onClose ?? clear}>
                        {index() === 0 && (
                          <>
                            <strong class={styles.title}>
                              {item.title}
                              {item.matches.length === 1 && match.heading && ' › ' + match.heading}
                            </strong>
                            <span class={styles.path}>{decodeURIComponent(item.path)}</span>
                          </>
                        )}
                        {item.matches.length > 1 ? (
                          <span class={styles.section}>
                            <Icon name="hash" class={styles.icon} />
                            <strong>{match.heading ?? ui.messages.search.introduction}</strong>
                            <SearchExcerpt excerpt={match.excerpt} />
                          </span>
                        ) : (
                          <SearchExcerpt excerpt={match.excerpt} />
                        )}
                      </a>
                    )}
                  </For>
                </div>
              )}
            </For>
            <Show when={search.more}>
              <button
                type="button"
                class={styles.more}
                data-more="true"
                onClick={() => search.more?.()}
                onKeyDown={moveFocus}
              >
                {ui.messages.search.more}
              </button>
            </Show>
          </div>
        </Show>
      </form>
    </Show>
  )
}

export function SiteSearch(props: {basePath: string; lang: string}) {
  const ui = useLanguage()
  const label = () => getMessages(props.lang).search.site
  const [open, setOpen] = createSignal(false)
  let dialog!: HTMLDialogElement

  onSettled(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k' ||
        document.querySelector('dialog[open]') ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest('input,textarea,select')))
      )
        return
      event.preventDefault()
      setOpen(true)
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  })
  createEffect(open, visible => {
    if (visible) dialog.showModal()
  })

  return (
    <Show when={ui.preference !== undefined}>
      <button
        class={site.button + ' ' + controls.icon}
        type="button"
        aria-label={label()}
        title={label() + ' (Ctrl/⌘ K)'}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" size={20} />
      </button>
      <Show when={open()}>
        <dialog
          ref={element => (dialog = element)}
          class={site.dialog}
          aria-label={label()}
          closedby="any"
          onClose={() => setOpen(false)}
        >
          <DocumentSearch basePath={props.basePath} onClose={() => dialog.close()} />
        </dialog>
      </Show>
    </Show>
  )
}
