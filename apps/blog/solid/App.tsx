import {createMemo, createEffect, Loading, onSettled, Show} from 'solid-js'
import {createRouter, useLocation, useNavigate} from '@solidjs/router'
import {bindNavigation, pageStore, prefetchVisible, type Store} from './navigation'
import {LanguageProvider, useLanguage} from './Language'
import {Shell} from './Shell'
import {Article, BlogShellBody} from './Article'
import {ProfileRail} from './ProfileRail'
import {TreePage} from './TreePage'
import {SiteSearch} from './SiteSearch'
import {Listing} from './Listing'
import {Home} from './Home'
import type {Boot, Content} from './data'
import type {SiteRecord} from '../src/build/types'
import listing from '../src/components/Listing.module.css'

function Missing(props: {base: string}) {
  const ui = useLanguage()
  return (
    <section class={listing.emptyPanel} data-route="not-found">
      <h1>{ui.messages.notFound.heading}</h1>
      <p>{ui.messages.notFound.body}</p>
      <p>
        <a href={props.base + '/'}>{ui.messages.notFound.backHome}</a>
      </p>
    </section>
  )
}

// The keyed page boundary passes an immutable publication record to this renderer.
function renderPage(content: Content, site: SiteRecord, readActivity: Store['readActivity']) {
  if (content.kind === 'article') return <Article site={site} article={content.article} />
  if (content.kind === 'tree') {
    if (!import.meta.env.SLUG_HAS_TREE) throw new Error('Tree outside this publication')
    return <TreePage site={site} page={content.page} tree={content.tree} />
  }
  const base = site.encodedBasePath
  return (
    <BlogShellBody rail={<ProfileRail profile={site.profile} license={site.license} />}>
      {content.kind === 'home' ? (
        <Home site={site} content={content} readActivity={readActivity} />
      ) : content.kind === 'missing' ? (
        <Missing base={base} />
      ) : content.kind === 'posts' ? (
        <Listing {...content} basePath={base} lang={site.lang} />
      ) : (
        <Listing {...content} items={content.intro?.projects ?? []} basePath={base} lang={site.lang} />
      )}
    </BlogShellBody>
  )
}

export function App(boot: Boot) {
  const store = pageStore(boot)
  const site = () => boot.site.site
  const base = () => site().encodedBasePath

  function Publication() {
    const ui = useLanguage()
    const location = useLocation()
    const navigate = useNavigate()
    let visible = boot.initial
    const result = createMemo(() => {
      const path = location.pathname
      const page = store.read(path)
      if (!(page instanceof Promise)) return {page}
      const fallback = path + location.search + location.hash
      return page.then(
        page => ({page}),
        () => ({page: visible, fallback}),
      )
    })
    // Handle failures only once this navigation wins. A late failure on an
    // abandoned route must never redirect the reader away from a newer page.
    createEffect(result, next => {
      visible = next.page
      if ('fallback' in next && typeof next.fallback === 'string') window.location.replace(next.fallback)
    })
    const current = createMemo(() => result().page)
    const activePath = () => {
      const {path, content} = current()
      const root = 'pagination' in content ? content.pagination?.first : undefined
      return (root ?? path).slice(base().length)
    }
    onSettled(() => {
      document.documentElement.dataset.solidReady = 'true'
      return bindNavigation(base(), store, navigate)
    })
    let first = true
    createEffect(current, page => {
      const controller = new AbortController()
      const main = document.getElementById('main-content')
      const figures = main?.querySelectorAll<HTMLElement>('figure[data-mermaid-diagram="true"]')
      if (figures?.length) {
        void import('../src/components/mermaid-pan-zoom')
          .then(({attachMermaidPanZoom}) => {
            if (!controller.signal.aborted)
              for (const figure of figures) attachMermaidPanZoom(figure, controller.signal)
          })
          .catch(() => {
            /* The prerendered diagram stays readable if the controls are offline. */
          })
      }
      if (!first) {
        document.title = page.title
        for (const node of document.head.querySelectorAll('[data-page]')) node.remove()
        document.head.insertAdjacentHTML('beforeend', page.head)
        const anchor =
          location.hash === '#archive-heading' || location.hash === '#posts-heading'
            ? document.getElementById(location.hash.slice(1))
            : null
        const target = anchor ?? main
        target?.focus({preventScroll: true})
      }
      if (page.prefetch) prefetchVisible(page.prefetch, base(), store, controller.signal)
      first = false
      return () => {
        controller.abort()
        store.leave(page)
      }
    })
    return (
      <Shell
        site={site()}
        nav={boot.site.nav}
        path={activePath()}
        search={boot.site.searchCacheTag ? <SiteSearch basePath={base()} lang={ui.lang} /> : null}
      >
        <Show keyed when={current()}>
          {page => renderPage(page.content, site(), store.readActivity)}
        </Show>
      </Shell>
    )
  }
  const Router = createRouter({routes: [{path: '*page', component: Publication}], base: base(), explicitLinks: true})
  return (
    <LanguageProvider siteLang={site().lang} basePath={base()}>
      <Loading>
        <Router url={boot.initial.path} />
      </Loading>
    </LanguageProvider>
  )
}
