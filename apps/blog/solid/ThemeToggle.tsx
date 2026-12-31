import {themeArtwork} from '../src/components/theme-artwork'
import {createSignal, NoHydration, onSettled} from 'solid-js'
import {
  applyThemeToDocument,
  nextThemePreference,
  readStoredThemePreference,
  THEME_STORAGE_KEY,
  writeStoredThemePreference,
  type ThemePreference,
} from '../src/components/theme'
import {useLanguage} from './Language'
import hint from './Shell.module.css'
import styles from '../src/components/ThemeToggle.module.css'

const artwork = import.meta.env.SSR ? themeArtwork(styles) : ''

export function ThemeToggle(props: {compact: boolean}) {
  const ui = useLanguage()
  let button!: HTMLButtonElement
  let tooltip!: HTMLSpanElement
  const [dismissed, setDismissed] = createSignal(false)
  onSettled(() => {
    if ('interestForElement' in HTMLButtonElement.prototype) {
      tooltip.setAttribute('popover', 'hint')
      button.setAttribute('interestfor', tooltip.id)
      return
    }
    // The CSS hover/focus fallback needs Escape even when the pointer
    // is over the button and keyboard focus is elsewhere.
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setDismissed(true)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })
  const [mode, setMode] = createSignal<ThemePreference>('auto')
  const [osDark, setDark] = createSignal(false)
  const effective = () => (mode() === 'auto' ? (osDark() ? 'dark' : 'light') : mode())

  function apply(next: ThemePreference) {
    setMode(next)
    applyThemeToDocument(next)
  }

  onSettled(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    function systemChanged() {
      setDark(media.matches)
      if (mode() === 'auto') applyThemeToDocument('auto')
    }
    function sync(event: StorageEvent) {
      if (event.key === THEME_STORAGE_KEY || event.key === null) apply(readStoredThemePreference())
    }
    // Never apply the server default over the pre-paint initializer.
    setDark(media.matches)
    apply(readStoredThemePreference())
    media.addEventListener('change', systemChanged)
    window.addEventListener('storage', sync)
    return () => {
      media.removeEventListener('change', systemChanged)
      window.removeEventListener('storage', sync)
    }
  })

  function label() {
    const {theme, switchTheme} = ui.messages.controls
    const current = mode() === 'auto' ? theme.auto + ' (' + theme[effective()] + ')' : theme[mode()]
    return switchTheme(current, theme[nextThemePreference(mode())])
  }
  function handleToggle() {
    const next = nextThemePreference(mode())
    apply(next)
    writeStoredThemePreference(next)
  }

  return (
    <div
      class={styles.root}
      data-compact={props.compact ? 'true' : 'false'}
      data-mode={mode()}
      data-theme-artwork="true"
    >
      {/* The artwork animates via CSS on a persistent node. Keep its paths out of the JS bundle. */}
      <NoHydration>
        {import.meta.env.SSR && (
          <svg
            aria-hidden="true"
            class={styles.artwork}
            fill="none"
            height="60"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="3"
            viewBox="0 0 106 60"
            width="106"
            // oxlint-disable-next-line solid/no-innerhtml -- Static theme artwork generated from local SVG paths at build time.
            innerHTML={artwork}
          />
        )}
      </NoHydration>

      <button
        ref={el => {
          button = el
        }}
        aria-labelledby="theme-hint"
        onPointerEnter={() => setDismissed(false)}
        onFocus={() => setDismissed(false)}
        class={styles.button}
        data-effective-theme={effective()}
        data-theme-mode={mode()}
        data-theme-toggle="true"
        onClick={handleToggle}
        type="button"
      >
        <span aria-hidden="true" class={styles.iconBox}>
          <span class={styles.iconLayer}>
            <svg
              class={`${styles.icon} ${styles.iconLight}`}
              fill="currentColor"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="-6 -6 36 36"
            >
              <circle cx="12" cy="12" r="5" />
              <line x1="12" x2="12" y1="1" y2="3" />
              <line x1="12" x2="12" y1="21" y2="23" />
              <line x1="4.22" x2="5.64" y1="4.22" y2="5.64" />
              <line x1="18.36" x2="19.78" y1="18.36" y2="19.78" />
              <line x1="1" x2="3" y1="12" y2="12" />
              <line x1="21" x2="23" y1="12" y2="12" />
              <line x1="4.22" x2="5.64" y1="19.78" y2="18.36" />
              <line x1="18.36" x2="19.78" y1="5.64" y2="4.22" />
            </svg>

            <svg class={`${styles.icon} ${styles.iconDark}`} fill="currentColor" stroke="none" viewBox="-6 -6 36 36">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>

            <svg
              class={`${styles.icon} ${styles.iconAutoLight}`}
              fill="none"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="-6 -6 36 36"
            >
              <circle cx="12" cy="12" r="5" />
              <line x1="12" x2="12" y1="1" y2="3" />
              <line x1="12" x2="12" y1="21" y2="23" />
              <line x1="4.22" x2="5.64" y1="4.22" y2="5.64" />
              <line x1="18.36" x2="19.78" y1="18.36" y2="19.78" />
              <line x1="1" x2="3" y1="12" y2="12" />
              <line x1="21" x2="23" y1="12" y2="12" />
              <line x1="4.22" x2="5.64" y1="19.78" y2="18.36" />
              <line x1="18.36" x2="19.78" y1="5.64" y2="4.22" />
            </svg>

            <svg
              class={`${styles.icon} ${styles.iconAutoDark}`}
              fill="none"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="-6 -6 36 36"
            >
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          </span>
        </span>
      </button>
      <span
        ref={el => {
          tooltip = el
        }}
        id="theme-hint"
        role="tooltip"
        data-component="Tooltip"
        class={hint.tooltip}
        hidden={dismissed()}
      >
        {label()}
      </span>
    </div>
  )
}
