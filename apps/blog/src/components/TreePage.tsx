import Link from 'next/link'
import {ArrowLeftIcon, ArrowRightIcon, FileIcon, FileDirectoryIcon} from '@primer/octicons-react'
import type {PageRecord, PublicationModel} from '../build/types'
import {treeSearchUrl} from '../build/tree-search'
import {TreeSearch} from './TreeSearch'
import {TreeMenu} from './TreeMenu'
import {treeNavigation} from '../lib/tree-navigation'
import {getMessages} from '../lib/i18n'
import {ArticlePanel} from './ArticlePanel'
import {BlogShellBody} from './BlogShell'
import {MobilePostToc, PostToc} from './PostToc'
import {LicenseFooter} from './ProfileRail'
import styles from './TreePage.module.css'

export function TreePage({page, publication}: {page: PageRecord; publication: PublicationModel}) {
  const {current, trail} = treeNavigation(publication, page)
  const root = trail[0]!
  const {lang, license} = publication.site
  const messages = getMessages(lang).tree
  const toc = page.toc ?? []
  const menu = <TreeMenu root={root.menu} current={current.href} />
  const rail = (
    <>
      {menu}
      <PostToc entries={toc} lang={lang} />
      <LicenseFooter lang={lang} license={license} />
    </>
  )
  return (
    <BlogShellBody rail={rail}>
      <div className={styles.page} data-route="tree">
        <TreeSearch
          key={current.href}
          title={root.title}
          lang={lang}
          url={treeSearchUrl(publication.site.encodedBasePath, page.section)}
        />
        <details className={styles.mobile}>
          <summary className={styles.summary}>{messages.contents}</summary>
          {menu}
        </details>
        <MobilePostToc entries={toc} lang={lang} />
        {trail.length > 1 && (
          <nav aria-label={messages.breadcrumbs} className={styles.crumbs}>
            {trail.slice(0, -1).map(item => (
              <span key={item.href}>
                <Link href={item.href}>{item.title}</Link> <span aria-hidden="true">/</span>
              </span>
            ))}
            <span aria-current="page">{current.title}</span>
          </nav>
        )}
        <ArticlePanel html={page.html} lang={page.lang} />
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
          <nav className={styles.pager} aria-label={messages.contents}>
            {current.previous && (
              <Link className={styles.pagerLink} rel="prev" href={current.previous.href}>
                <span className={styles.direction}>
                  <ArrowLeftIcon /> {messages.previous}
                </span>
                {current.previous.title}
              </Link>
            )}
            {current.next && (
              <Link className={styles.pagerLink} rel="next" href={current.next.href}>
                <span className={styles.direction}>
                  {messages.next} <ArrowRightIcon />
                </span>
                {current.next.title}
              </Link>
            )}
          </nav>
        )}
      </div>
    </BlogShellBody>
  )
}
