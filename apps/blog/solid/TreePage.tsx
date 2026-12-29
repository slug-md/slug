import {onSettled} from 'solid-js'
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

function Branch({item, current, basePath}: {item: MenuItem; current: string; basePath: string}) {
  const link = (
    <a
      class={styles.branchLink}
      href={siteHref(basePath, item.href)}
      aria-current={item.href === current ? 'page' : undefined}
    >
      {item.title}
    </a>
  )
  if (!item.children?.length) return link
  return (
    <details open={current.startsWith(item.href)}>
      <summary class={styles.summary}>{link}</summary>
      <ul class={styles.branches}>
        {item.children.map(child => (
          <li>
            <Branch item={child} current={current} basePath={basePath} />
          </li>
        ))}
      </ul>
    </details>
  )
}

function TreeMenu({tree, basePath}: {tree: TreeData; basePath: string}) {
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
    <nav aria-label={tree.menu.title} class={styles.menu} ref={element => (container = element)}>
      <Branch item={tree.menu} current={tree.current.href} basePath={basePath} />
    </nav>
  )
}

export function TreePage({page, site, tree}: {page: PageRecord; site: SiteRecord; tree: TreeData}) {
  const ui = useLanguage()
  const basePath = site.encodedBasePath
  const lang = page.lang ?? site.lang
  const entries = page.toc ?? []
  const {previous, next} = tree
  return (
    <BlogShellBody
      rail={
        <>
          <TreeMenu tree={tree} basePath={basePath} />
          <PostToc entries={entries} contentLang={lang} />
          <LicenseFooter license={site.license} />
        </>
      }
    >
      <div class={styles.page} data-route="tree">
        <DocumentSearch
          title={tree.menu.title}
          folders={tree.folders}
          pageCount={tree.pageCount}
          basePath={basePath}
          section={page.section}
        />
        <details class={styles.mobile}>
          <summary class={styles.summary}>{ui.messages.tree.contents}</summary>
          <TreeMenu tree={tree} basePath={basePath} />
        </details>
        <MobilePostToc entries={entries} contentLang={lang} />
        {tree.ancestors.length > 0 && (
          <nav class={styles.crumbs} aria-label={ui.messages.tree.breadcrumbs}>
            {tree.ancestors.map(item => (
              <span>
                <a href={siteHref(basePath, item.href)}>{item.title}</a> <span aria-hidden="true">/</span>
              </span>
            ))}
            <span aria-current="page">{tree.current.title}</span>
          </nav>
        )}
        <ArticlePanel html={page.html} lang={lang} basePath={basePath} translations={page.translations} />
        {tree.children.length > 0 && (
          <ul class={styles.children}>
            {tree.children.map(item => (
              <li class={styles.child}>
                <a class={styles.childLink} href={siteHref(basePath, item.href)}>
                  <span class={styles.icon}>
                    <Icon name={item.href.endsWith('/') ? 'file-directory' : 'file'} />
                  </span>
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
        )}
        {(previous || next) && (
          <nav class={styles.pager} aria-label={ui.messages.tree.contents}>
            {previous && (
              <a class={styles.pagerLink} rel="prev" href={siteHref(basePath, previous.href)}>
                <span class={styles.direction}>
                  <Icon name="arrow-left" /> {ui.messages.tree.previous}
                </span>
                {previous.title}
              </a>
            )}
            {next && (
              <a class={styles.pagerLink} rel="next" href={siteHref(basePath, next.href)}>
                <span class={styles.direction}>
                  <Icon name="arrow-right" /> {ui.messages.tree.next}
                </span>
                {next.title}
              </a>
            )}
          </nav>
        )}
      </div>
    </BlogShellBody>
  )
}
