'use client'

import {themeArtwork} from './theme-artwork'
import {Tooltip} from '@primer/react'
import {useEffect, useSyncExternalStore} from 'react'
import {
  applyThemeToDocument,
  nextThemePreference,
  readStoredThemePreference,
  THEME_STORAGE_KEY,
  writeStoredThemePreference,
  type ThemePreference,
} from './theme'
import {useLanguage} from './LanguageProvider'
import styles from './ThemeToggle.module.css'

interface ThemeToggleProps {
  compact?: boolean
}

const themeListeners = new Set<() => void>()
let currentInMemoryTheme: ThemePreference | null = null

function subscribeTheme(onStoreChange: () => void): () => void {
  themeListeners.add(onStoreChange)
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      currentInMemoryTheme = readStoredThemePreference()
      applyThemeToDocument(currentInMemoryTheme)
      onStoreChange()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    themeListeners.delete(onStoreChange)
    window.removeEventListener('storage', onStorage)
  }
}

function getThemeSnapshot(): ThemePreference {
  if (currentInMemoryTheme !== null) return currentInMemoryTheme
  currentInMemoryTheme = readStoredThemePreference()
  return currentInMemoryTheme
}

function getThemeServerSnapshot(): ThemePreference {
  return 'auto'
}

function setGlobalTheme(mode: ThemePreference): void {
  currentInMemoryTheme = mode
  applyThemeToDocument(mode)
  writeStoredThemePreference(mode)
  for (const listener of themeListeners) {
    listener()
  }
}

function subscribeOsDark(onStoreChange: () => void): () => void {
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  mq.addEventListener('change', onStoreChange)
  return () => mq.removeEventListener('change', onStoreChange)
}

function getOsDarkSnapshot(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function getOsDarkServerSnapshot(): boolean {
  return false
}

function getEffectiveScheme(mode: ThemePreference, osDark: boolean): 'light' | 'dark' {
  if (mode === 'light') return 'light'
  if (mode === 'dark') return 'dark'
  return osDark ? 'dark' : 'light'
}

export function ThemeToggle({compact = false}: ThemeToggleProps) {
  const mode = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeServerSnapshot)
  const osDark = useSyncExternalStore(subscribeOsDark, getOsDarkSnapshot, getOsDarkServerSnapshot)

  useEffect(() => {
    // Hydration starts with the server defaults. Keep the pre-paint theme intact.
    applyThemeToDocument(getThemeSnapshot())
  }, [mode, osDark])

  const effective = getEffectiveScheme(mode, osDark)
  const next = nextThemePreference(mode)
  const {controls} = useLanguage().messages
  const {theme} = controls
  const current = mode === 'auto' ? `${theme.auto} (${theme[effective]})` : theme[mode]
  const label = controls.switchTheme(current, theme[next])

  const handleToggle = () => {
    setGlobalTheme(nextThemePreference(mode))
  }

  return (
    <div className={styles.root} data-compact={compact ? 'true' : 'false'} data-mode={mode} data-theme-artwork="true">
      <svg
        aria-hidden="true"
        className={styles.artwork}
        fill="none"
        focusable="false"
        height="60"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="3"
        viewBox="0 0 106 60"
        width="106"
        dangerouslySetInnerHTML={{__html: themeArtwork(styles)}}
      />

      <Tooltip direction="sw" text={label} type="label">
        <button
          className={styles.button}
          data-effective-theme={effective}
          data-theme-mode={mode}
          data-theme-toggle="true"
          onClick={handleToggle}
          type="button"
        >
          <span aria-hidden="true" className={styles.iconBox}>
            <span className={styles.iconLayer}>
              <svg
                className={`${styles.icon} ${styles.iconLight}`}
                fill="currentColor"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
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
                className={`${styles.icon} ${styles.iconDark}`}
                fill="currentColor"
                stroke="none"
                viewBox="-6 -6 36 36"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>

              <svg
                className={`${styles.icon} ${styles.iconAutoLight}`}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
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
                className={`${styles.icon} ${styles.iconAutoDark}`}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                viewBox="-6 -6 36 36"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </span>
          </span>
        </button>
      </Tooltip>
    </div>
  )
}
