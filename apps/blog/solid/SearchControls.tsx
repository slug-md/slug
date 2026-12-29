import {createMemo, createUniqueId, For, onSettled, Show} from 'solid-js'
import {Icon} from './Icon'
import {useLanguage} from './Language'
import styles from '../src/components/SearchControls.module.css'
import controls from './Search.module.css'

interface SearchMenu {
  label: string
  value: string
  options: {label: string; value: string}[]
  counts?: ReadonlyMap<string, number>
  onChange: (value: string) => void
}

function selected(menu: SearchMenu) {
  return menu.options.find(option => option.value === menu.value) ?? menu.options[0]
}

// These controls mount only once the client has taken over the static page.
function FilterMenu(props: {menu: SearchMenu}) {
  const id = createUniqueId()
  let trigger!: HTMLButtonElement
  let panel!: HTMLDivElement
  let keyboard = false
  const invoker = 'commandForElement' in HTMLButtonElement.prototype
  const focusGroup = 'focusGroup' in HTMLElement.prototype
  const choices = () => Array.from(panel.querySelectorAll<HTMLButtonElement>('button:enabled'))

  function toggle(event: ToggleEvent) {
    const open = event.newState === 'open'
    trigger.setAttribute('aria-expanded', String(open))
    if (!open) return
    if (!CSS.supports('position-area: block-end')) {
      const rect = trigger.getBoundingClientRect()
      panel.style.left = Math.max(0, rect.right - panel.offsetWidth) + 'px'
      panel.style.top =
        Math.max(0, rect.bottom + panel.offsetHeight > innerHeight ? rect.top - panel.offsetHeight : rect.bottom) + 'px'
    }
    if (keyboard) choices()[0]?.focus()
    else trigger.focus({preventScroll: true})
  }

  function navigate(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      panel.hidePopover()
      return
    }
    if (focusGroup || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const items = choices()
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? -1 : current + (event.key === 'ArrowUp' ? -1 : 1)
    event.preventDefault()
    items.at(index % items.length)?.focus()
  }

  onSettled(() => {
    function closeOutside(event: FocusEvent) {
      if (event.target !== trigger && !panel.contains(event.target as Node) && panel.matches(':popover-open'))
        panel.hidePopover()
    }
    document.addEventListener('focusin', closeOutside)
    return () => document.removeEventListener('focusin', closeOutside)
  })

  return (
    <>
      <button
        ref={element => (trigger = element)}
        id={id}
        type="button"
        tabindex={0}
        class={styles.trigger + ' ' + controls.trigger}
        aria-describedby={id + '-selected'}
        aria-haspopup="menu"
        aria-expanded="false"
        commandfor={invoker ? id + '-options' : undefined}
        command={invoker ? 'toggle-popover' : undefined}
        popovertarget={invoker ? undefined : id + '-options'}
        onClick={event => {
          keyboard = event.detail === 0
        }}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          if (panel.matches(':popover-open')) choices()[0]?.focus()
          else trigger.click()
        }}
      >
        {props.menu.label}
        <Icon name="triangle-down" />
      </button>
      <div
        ref={element => (panel = element)}
        id={id + '-options'}
        popover="auto"
        class={controls.panel}
        onToggle={toggle}
      >
        <div {...{focusgroup: 'menu nomemory'}} role="menu" aria-labelledby={id}>
          <div role="group" aria-label={props.menu.label}>
            <For each={props.menu.options} keyed={option => option.value}>
              {option => {
                const checked = () => selected(props.menu).value === option().value
                const count = () => props.menu.counts && (props.menu.counts.get(option().value) ?? 0)
                return (
                  <button
                    type="button"
                    class={controls.option}
                    role="menuitemradio"
                    tabindex={focusGroup ? undefined : -1}
                    aria-checked={checked() ? 'true' : 'false'}
                    aria-label={count() === undefined ? undefined : option().label + ' (' + count() + ')'}
                    disabled={count() === 0 && option().value !== '' && !checked()}
                    onKeyDown={navigate}
                    onClick={() => {
                      props.menu.onChange(option().value)
                      trigger.focus()
                      panel.hidePopover()
                    }}
                  >
                    <span>{option().label}</span>
                    <Show when={count() !== undefined}>
                      <span class={controls.count} data-component="CounterLabel">
                        {count()}
                      </span>
                    </Show>
                  </button>
                )
              }}
            </For>
          </div>
        </div>
      </div>
      <span hidden id={id + '-selected'}>
        {selected(props.menu).label}
      </span>
    </>
  )
}

interface ControlProps {
  label: string
  placeholder?: string
  showIcon?: boolean
  query: string
  onQueryChange: (query: string) => void
  onInputFocus?: () => void
  onInputKeyDown?: (event: KeyboardEvent) => void
  menus: SearchMenu[]
  retry?: () => void
  status: string
  onClear: () => void
  onClose?: () => void
}

export function SearchControls(props: ControlProps) {
  const ui = useLanguage()
  let input!: HTMLInputElement
  const summary = createMemo(() =>
    props.menus.flatMap(menu => {
      const choice = selected(menu)
      return choice === menu.options[0] ? [] : [choice.label]
    }),
  )
  const active = () => !!(props.query.trim() || summary().length)
  return (
    <>
      <div class={styles.controls}>
        <div class={styles.field + ' ' + controls.field}>
          <Show when={props.showIcon}>
            <Icon name="search" />
          </Show>
          <input
            class={controls.input}
            ref={element => (input = element)}
            type={props.onClose ? 'text' : 'search'}
            role={props.onClose ? 'searchbox' : undefined}
            inputmode="search"
            aria-label={props.label}
            placeholder={props.placeholder ?? props.label}
            autocapitalize="none"
            autocorrect="off"
            spellcheck={false}
            value={props.query}
            onFocus={() => props.onInputFocus?.()}
            onKeyDown={event => props.onInputKeyDown?.(event)}
            onInput={event => props.onQueryChange(event.currentTarget.value)}
          />
        </div>
        <Show when={props.onClose}>
          <button
            type="button"
            class={controls.icon}
            aria-label={ui.messages.search.close}
            onClick={() => props.onClose?.()}
          >
            <Icon name="x" />
          </button>
        </Show>
        <Show when={props.menus.length > 0}>
          <div class={styles.menus} data-count={props.menus.length}>
            <For each={props.menus} keyed={menu => menu.label}>
              {menu => <FilterMenu menu={menu()} />}
            </For>
          </div>
        </Show>
      </div>
      <div class={active() ? styles.feedback : 'sr-only'}>
        <span role="status" class={styles.status}>
          {[props.status, ...summary()].join(' · ')}
        </span>
        <Show when={props.retry}>
          <button class={controls.link} type="button" onClick={() => props.retry?.()}>
            {ui.messages.search.retry}
          </button>
        </Show>
        <Show when={active() && !props.onClose}>
          <button
            type="button"
            class={controls.link}
            onClick={() => {
              props.onClear()
              input.focus()
            }}
          >
            <Icon name="x" /> {ui.messages.filters.clear}
          </button>
        </Show>
      </div>
    </>
  )
}

// Only Pagefind's mark delimiters are markup. Render all other text literally.
export function SearchExcerpt(props: {excerpt: string; fallback?: string}) {
  return <span class={styles.excerpt}>{highlight(props.excerpt, props.fallback)}</span>
}

function highlight(excerpt: string, fallback?: string) {
  const parts = excerpt.split(/<\/?mark>/)
  if (parts.length === 1 && fallback) return fallback
  if (parts.length > 1 && parts[0].length > 32) {
    const context = Array.from(parts[0]).slice(-32).join('')
    parts[0] = '… ' + context.replace(/^.*[.!?。！？]\s*|^\S+\s+(?=\S)/u, '')
  }
  return parts.map((part, index) => {
    const text = part.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    return index % 2 ? <mark class={styles.match}>{text}</mark> : text
  })
}
