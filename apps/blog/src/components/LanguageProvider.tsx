'use client'

import {isInterfaceLanguage, type InterfaceLanguage} from '@slug/contract'
import {createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode} from 'react'
import {getMessages, resolveLocaleKey, type SiteMessages} from '../lib/i18n'

type Preference = InterfaceLanguage | ''

function languageStore(key: string) {
  const listeners = new Set<() => void>()
  let inMemory: Preference | undefined

  function snapshot(): Preference {
    if (inMemory !== undefined) return inMemory
    try {
      const value = localStorage.getItem(key)
      if (isInterfaceLanguage(value)) return value
    } catch {
      // Storage can be disabled in a private window.
    }
    return ''
  }

  function notify() {
    for (const listener of listeners) listener()
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return
    inMemory = undefined
    notify()
  }

  function subscribe(listener: () => void) {
    listeners.add(listener)
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) window.removeEventListener('storage', onStorage)
    }
  }

  function choose(value: string) {
    if (value !== '' && !isInterfaceLanguage(value)) return
    try {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
      inMemory = undefined
    } catch {
      inMemory = value
    }
    notify()
  }
  return {snapshot, subscribe, choose}
}

interface LanguageState {
  siteLang: string
  lang: string
  locale: InterfaceLanguage
  messages: SiteMessages
  preference: Preference | undefined
  choose: (value: string) => void
}

const LanguageContext = createContext<LanguageState | null>(null)

export function LanguageProvider({
  siteLang,
  basePath,
  children,
}: {
  siteLang: string
  basePath: string
  children: ReactNode
}) {
  const store = useMemo(() => languageStore('slug.language:' + (basePath || '/')), [basePath])
  // The static export and the first hydration render always agree, including without storage.
  const preference = useSyncExternalStore(store.subscribe, store.snapshot, () => undefined)
  const lang = preference || siteLang
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const value = useMemo(
    () => ({
      siteLang,
      lang,
      preference,
      choose: store.choose,
      locale: resolveLocaleKey(lang),
      messages: getMessages(lang),
    }),
    [siteLang, lang, preference, store],
  )
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  const state = useContext(LanguageContext)
  if (!state) throw new Error('Missing LanguageProvider')
  return state
}
