export type ThemePreference = 'auto' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'slug.theme.mode'

/**
 * Tiny synchronous FOUC-prevention script injected immediately after <meta name="color-scheme">
 * in <head>. Applies any stored override before first paint and degrades silently when
 * localStorage is denied (e.g. SecurityError in strict privacy modes).
 */
export const THEME_INIT_SCRIPT = `(function(){try{var v=localStorage.getItem('${THEME_STORAGE_KEY}');var m=(v==='light'||v==='dark')?v:'auto';var d=document.documentElement;d.dataset.colorMode=m;d.dataset.lightTheme='light';d.dataset.darkTheme='dark';var meta=document.querySelector('meta[name="color-scheme"]');if(meta){meta.setAttribute('content',m==='auto'?'light dark':m);}}catch(e){}})();`

export function nextThemePreference(current: ThemePreference): ThemePreference {
  if (current === 'auto') return 'light'
  if (current === 'light') return 'dark'
  return 'auto'
}

export function readStoredThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (raw === 'light' || raw === 'dark') return raw
    return 'auto'
  } catch {
    return 'auto'
  }
}

export function writeStoredThemePreference(mode: ThemePreference): void {
  try {
    if (mode === 'auto') {
      window.localStorage.removeItem(THEME_STORAGE_KEY)
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode)
    }
  } catch {
    // Ignore storage denial errors; in-memory theme state still updates the DOM cleanly
  }
}

export function applyThemeToDocument(mode: ThemePreference): void {
  const root = document.documentElement
  root.dataset.colorMode = mode
  root.dataset.lightTheme = 'light'
  root.dataset.darkTheme = 'dark'
  const meta = document.querySelector('meta[name="color-scheme"]')
  if (meta) {
    meta.setAttribute('content', mode === 'auto' ? 'light dark' : mode)
  }
}
