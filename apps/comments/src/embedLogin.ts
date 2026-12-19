import {request} from './api'

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

export async function signInInTab(query: string) {
  // Open synchronously during user activation. Leave tab vs window to the browser.
  const tab = window.open('about:blank', '_blank')
  if (!tab) throw new Error('Allow new tabs for sign-in or continue on the thread page.')
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)))
  const params = new URLSearchParams(query)
  try {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    params.set('challenge', encode(new Uint8Array(hash)))
  } catch {
    tab.location.href = '/auth/login?' + query
    return
  }
  const code = await new Promise<string | null>((resolve, reject) => {
    function finish(value: string | null) {
      window.removeEventListener('message', ready)
      clearInterval(timer)
      resolve(value)
    }
    function ready(event: MessageEvent) {
      if (event.origin !== location.origin || !tab || event.source !== tab || event.data !== 'auth-ready') return
      try {
        const code = tab.document.documentElement.dataset.exchange
        if (code) finish(code)
      } catch {
        // Navigation changed the tab's origin before the event arrived.
        finish(null)
      }
    }
    const deadline = Date.now() + 600000
    const timer = setInterval(() => {
      if (tab.closed || Date.now() > deadline) finish(null)
    }, 500)
    window.addEventListener('message', ready)
    try {
      tab.location.replace('/auth/login?' + params)
    } catch (error) {
      reject(error)
      finish(null)
    }
  })
  if (!code) return
  await request('', {code, verifier}, '/auth/exchange')
  // Leave a navigated tab alone.
  try {
    if (tab.document.documentElement.dataset.exchange === code) tab.close()
  } catch {
    // The reader already left the completion page.
  }
  return true
}
