import {createEffect, createMemo, Loading, onSettled, Show} from 'solid-js'
import {useLocation, useNavigate} from '@solidjs/router'
import type {Page} from '../worker/render'
import Home from '../pages/index'
import New from '../pages/new'
import Article from '../pages/Article'
import Discussion from '../pages/Discussion'
import Member from '../pages/Member'
import Blogs from '../pages/blogs'
import Topics from '../pages/Topics'
import Authors from '../pages/Authors'
import {BookmarksPage} from './Bookmarks'
import {PageError} from './PageError'
import {Router, matchPage, pageType} from './router'

export interface Boot {
  version: string
  page: Page
}

// The keyed Show gives each loaded page its own component lifetime.
function renderPage(page: Page) {
  switch (page.view) {
    case 'timeline':
      return <Home {...page.props} />
    case 'new':
      return <New {...page.props} />
    case 'article':
      return <Article {...page.props} />
    case 'discussion':
      return <Discussion {...page.props} />
    case 'member':
      return <Member {...page.props} />
    case 'blogs':
      return <Blogs {...page.props} />
    case 'bookmarks':
      return <BookmarksPage {...page.props} />
    case 'topics':
      return <Topics {...page.props} />
    case 'authors':
      return <Authors {...page.props} />
    case 'error':
      return <PageError {...page.props} />
  }
}

async function load(path: string, version: string) {
  // Follow redirects with a real document request so the browser keeps the
  // canonical URL. Always re-read viewer-specific data, including on Back.
  const response = await fetch(path, {headers: {Accept: pageType}, redirect: 'error', mode: 'same-origin'})
  const data: Boot = await response.json()
  if (data.version !== version || !data.page) throw new Error('Incompatible page')
  return data.page
}

function Community(props: {boot: Boot}) {
  const location = useLocation()
  const navigate = useNavigate()
  let initial = true
  let visible: Page
  const result = createMemo(() => {
    const path = location.pathname + location.search
    if (initial) {
      initial = false
      visible = props.boot.page
      return {page: visible}
    }
    return load(path, props.boot.version).then(
      page => ({page}),
      () => ({page: visible, fallback: path}),
    )
  })
  // Wait for the winning navigation before focusing or replacing the URL.
  createEffect(result, next => {
    if ('fallback' in next && typeof next.fallback === 'string') {
      window.location.replace(next.fallback + location.hash)
    } else if (visible !== next.page) {
      visible = next.page
      const main = document.querySelector('main')
      if (main) {
        const fragment = location.hash && document.getElementById(location.hash.slice(1))
        const target = fragment && main.contains(fragment) ? fragment : main
        if (target.tabIndex < 0) target.tabIndex = -1
        target.focus({preventScroll: true})
      }
    }
  })
  onSettled(() => {
    function follow(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey
      )
        return
      const anchor = event.target instanceof Element && event.target.closest('a[href]')
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.target ||
        anchor.hasAttribute('download') ||
        anchor.relList.contains('external') ||
        anchor.closest('.markdown-body')
      )
        return
      const url = new URL(anchor.href)
      if (url.origin !== window.location.origin || !matchPage(url)) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      event.preventDefault()
      navigate(url.pathname + url.search + url.hash, {resolve: false})
    }
    document.addEventListener('click', follow)
    document.documentElement.dataset.solidReady = 'true'
    return () => document.removeEventListener('click', follow)
  })
  return (
    <Show keyed when={result().page}>
      {renderPage}
    </Show>
  )
}

export function App(props: {url: string; boot: Boot}) {
  return (
    <Loading>
      <Router url={props.url}>{() => <Community boot={props.boot} />}</Router>
    </Loading>
  )
}
