import Link from 'next/link'
import {ArrowLeftIcon, ArrowRightIcon, FileIcon, FileDirectoryIcon} from '@primer/octicons-react'
import type {PageRecord, PublicationModel} from '../build/types'
import {DocumentSearch} from './DocumentSearch'
import {TreeLabel, TreeMenu, TreeNav} from './TreeMenu'
import {treeNavigation} from '../lib/tree-navigation'
import {ArticlePanel} from './ArticlePanel'
import {BlogShellBody} from './BlogShell'
import {MobilePostToc, PostToc} from './PostToc'
import {LicenseFooter} from './ProfileRail'
import styles from './TreePage.module.css'

export function TreePage({page, publication}: {page: PageRecord; publication: PublicationModel}) {
  const {current, trail} = treeNavigation(publication, page)
  const root = trail[0]!
  const {lang, license} = publication.site
  const folders = root.children.filter(item => item.href.endsWith('/'))
  const toc = page.toc ?? []
  const menu = <TreeMenu root={root.menu} current={current.href} />
  const rail = (
    <>
      {menu}
      <PostToc entries={toc} contentLang={page.lang ?? lang} />
      <LicenseFooter license={license} />
    </>
  )
  return (
    <BlogShellBody rail={rail}>
      <div className={styles.page} data-route="tree">
        <DocumentSearch
          key={current.href}
          title={root.title}
          folders={folders.map(item => ({value: item.href, label: item.title, count: item.pageCount}))}
          pageCount={root.pageCount}
          basePath={publication.site.encodedBasePath}
          section={page.section}
        />
        <details className={styles.mobile}>
          <summary className={styles.summary}>
            <TreeLabel name="contents" />
          </summary>
          {menu}
        </details>
        <MobilePostToc entries={toc} contentLang={page.lang ?? lang} />
        {trail.length > 1 && (
          <TreeNav label="breadcrumbs">
            {trail.slice(0, -1).map(item => (
              <span key={item.href}>
                <Link href={item.href}>{item.title}</Link> <span aria-hidden="true">/</span>
              </span>
            ))}
            <span aria-current="page">{current.title}</span>
          </TreeNav>
        )}
        <ArticlePanel html={page.html} lang={page.lang ?? lang} translations={page.translations} />
        {current.children.length > 0 && (
          <ul className={styles.children}>
            {current.children.map(item => (
              <li className={styles.child} key={item.href}>
                <Link className={styles.childLink} href={item.href}>
                  {item.href.endsWith('/') ? (
                    <FileDirectoryIcon className={styles.icon} />
                  ) : (
                    <FileIcon className={styles.icon} />
                  )}
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(current.previous || current.next) && (
          <TreeNav label="contents">
            {current.previous && (
              <Link className={styles.pagerLink} rel="prev" href={current.previous.href}>
                <span className={styles.direction}>
                  <ArrowLeftIcon /> <TreeLabel name="previous" />
                </span>
                {current.previous.title}
              </Link>
            )}
            {current.next && (
              <Link className={styles.pagerLink} rel="next" href={current.next.href}>
                <span className={styles.direction}>
                  <TreeLabel name="next" /> <ArrowRightIcon />
                </span>
                {current.next.title}
              </Link>
            )}
          </TreeNav>
        )}
      </div>
    </BlogShellBody>
  )
}
