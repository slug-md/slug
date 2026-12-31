import {isInterfaceLanguage, type InterfaceLanguage} from '@slug/contract'
import {createContext, createSignal, onSettled, useContext} from 'solid-js'
import type {JSX} from '@solidjs/web'
import {getMessages, resolveLocaleKey, type SiteMessages} from '../src/lib/i18n'

interface LanguageState {
  readonly siteLang: string
  readonly lang: string
  readonly locale: InterfaceLanguage
  readonly messages: SiteMessages
  readonly preference: InterfaceLanguage | '' | undefined
  choose(value: string): void
}

const Language = createContext<LanguageState>()

export function useLanguage() {
  return useContext(Language)
}

export function LanguageProvider(props: {siteLang: string; basePath: string; children: JSX.Element}) {
  // Keep the author’s language for static HTML and the initial hydration pass.
  const [preference, setPreference] = createSignal<LanguageState['preference']>(undefined)
  const key = () => 'slug.language:' + (props.basePath || '/')
  const lang = () => preference() || props.siteLang

  function update(value: string | null) {
    const chosen = isInterfaceLanguage(value) ? value : ''
    setPreference(chosen)
    document.documentElement.lang = chosen || props.siteLang
  }

  onSettled(() => {
    try {
      update(localStorage.getItem(key()))
    } catch {
      update(null)
    }
    function sync(event: StorageEvent) {
      if (event.key === key() || event.key === null) update(event.newValue)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  })

  const state: LanguageState = {
    get siteLang() {
      return props.siteLang
    },
    get lang() {
      return lang()
    },
    get locale() {
      return resolveLocaleKey(lang())
    },
    get messages() {
      return getMessages(lang())
    },
    get preference() {
      return preference()
    },
    choose(value) {
      if (value && !isInterfaceLanguage(value)) return
      update(value)
      try {
        if (value) localStorage.setItem(key(), value)
        else localStorage.removeItem(key())
      } catch {
        // The in-memory selection still applies when browser storage is disabled.
      }
    },
  }
  return <Language value={state}>{props.children}</Language>
}
