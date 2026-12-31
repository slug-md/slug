import {For, onSettled, Show} from 'solid-js'
import type {PageRecord, SiteRecord} from '../src/build/types'
import {siteHref} from '../src/lib/href'
import type {MenuItem} from '../src/lib/tree-navigation'
import type {TreeData} from './tree-data'
import styles from '../src/components/TreePage.module.css'
import {ArticlePanel, BlogShellBody} from './Article'
import {Icon} from './Icon'
import {useLanguage} from './Language'
import {MobilePostToc, PostToc} from './PostToc'
import {LicenseFooter} from './ProfileRail'
import {DocumentSearch} from './SiteSearch'

function Branch(props: {item: MenuItem; current: string; basePath: string}) {
  const link = (
    <a
      class={styles.branchLink}
      href={siteHref(props.basePath, props.item.href)}
      aria-current={props.item.href === props.current ? 'page' : undefined}
    >
      {props.item.title}
    </a>
  )
  return (
    <Show when={props.item.children?.length} fallback={link}>
      <details open={props.current.startsWith(props.item.href)}>
        <summary class={styles.summary}>{link}</summary>
        <ul class={styles.branches}>
          <For each={props.item.children}>
            {child => (
              <li>
                <Branch item={child} current={props.current} basePath={props.basePath} />
              </li>
            )}
          </For>
        </ul>
      </details>
    </Show>
  )
}

function TreeMenu(props: {tree: TreeData; basePath: string}) {
  let container!: HTMLElement
  onSettled(() => {
    function reveal() {
      const active = container.querySelector('[aria-current="page"]')
      if (!active || !container.clientHeight) return
      const {top, bottom} = active.getBoundingClientRect()
      const bounds = container.getBoundingClientRect()
      if (top < bounds.top || bottom > bounds.bottom)
        container.scrollTop += top - bounds.top - container.clientHeight / 2
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(container)
    return () => observer.disconnect()
  })
  return (
    <nav aria-label={props.tree.menu.title} class={styles.menu} ref={element => (container = element)}>
      <Branch item={props.tree.menu} current={props.tree.current.href} basePath={props.basePath} />
    </nav>
  )
}

export function TreePage(props: {page: PageRecord; site: SiteRecord; tree: TreeData}) {
  const ui = useLanguage()
  const basePath = () => props.site.encodedBasePath
  const lang = () => props.page.lang ?? props.site.lang
  const entries = () => props.page.toc ?? []
  return (
    <BlogShellBody
      rail={
        <>
          <TreeMenu tree={props.tree} basePath={basePath()} />
          <PostToc entries={entries()} contentLang={lang()} />
          <LicenseFooter license={props.site.license} />
        </>
      }
    >
      <div class={styles.page} data-route="tree">
        <DocumentSearch
          title={props.tree.menu.title}
          folders={props.tree.folders}
          pageCount={props.tree.pageCount}
          basePath={basePath()}
          section={props.page.section}
        />
        <details class={styles.mobile}>
          <summary class={styles.summary}>{ui.messages.tree.contents}</summary>
          <TreeMenu tree={props.tree} basePath={basePath()} />
        </details>
        <MobilePostToc entries={entries()} contentLang={lang()} />
        {props.tree.ancestors.length > 0 && (
          <nav class={styles.crumbs} aria-label={ui.messages.tree.breadcrumbs}>
            <For each={props.tree.ancestors}>
              {item => (
                <span>
                  <a href={siteHref(basePath(), item.href)}>{item.title}</a> <span aria-hidden="true">/</span>
                </span>
              )}
            </For>
            <span aria-current="page">{props.tree.current.title}</span>
          </nav>
        )}
        <ArticlePanel
          html={props.page.html}
          lang={lang()}
          basePath={basePath()}
          translations={props.page.translations}
        />
        {props.tree.children.length > 0 && (
          <ul class={styles.children}>
            <For each={props.tree.children}>
              {item => (
                <li class={styles.child}>
                  <a class={styles.childLink} href={siteHref(basePath(), item.href)}>
                    <span class={styles.icon}>
                      <Icon name={item.href.endsWith('/') ? 'file-directory' : 'file'} />
                    </span>
                    {item.title}
                  </a>
                </li>
              )}
            </For>
          </ul>
        )}
        {(props.tree.previous || props.tree.next) && (
          <nav class={styles.pager} aria-label={ui.messages.tree.contents}>
            {props.tree.previous && (
              <a class={styles.pagerLink} rel="prev" href={siteHref(basePath(), props.tree.previous.href)}>
                <span class={styles.direction}>
                  <Icon name="arrow-left" /> {ui.messages.tree.previous}
                </span>
                {props.tree.previous.title}
              </a>
            )}
            {props.tree.next && (
              <a class={styles.pagerLink} rel="next" href={siteHref(basePath(), props.tree.next.href)}>
                <span class={styles.direction}>
                  <Icon name="arrow-right" /> {ui.messages.tree.next}
                </span>
                {props.tree.next.title}
              </a>
            )}
          </nav>
        )}
      </div>
    </BlogShellBody>
  )
}
