'use client'

import {NavList} from '@primer/react'
import type {ReactNode} from 'react'
import type {TocEntry} from '../build/types'
import {useLanguage} from './LanguageProvider'
import styles from './PostToc.module.css'

interface PostTocProps {
  entries: TocEntry[]
  contentLang: string
  footer?: ReactNode
}

export function PostToc({entries, contentLang, footer}: PostTocProps) {
  const {messages} = useLanguage()
  if (entries.length === 0) return null

  return (
    <aside aria-label={messages.toc.ariaLabel} className={styles.root} data-post-toc="true">
      <div className={styles.tocSection}>
        <h2 className={styles.heading}>{messages.toc.heading}</h2>
        <NavList aria-label={messages.toc.ariaLabel} className={styles.navList}>
          {entries.map(entry => (
            <NavList.Item className={styles.navItem} data-depth={entry.depth} href={`#${entry.id}`} key={entry.id}>
              <span lang={contentLang}>{entry.text}</span>
            </NavList.Item>
          ))}
        </NavList>
      </div>

      {footer}
    </aside>
  )
}

export function MobilePostToc({entries, contentLang}: Omit<PostTocProps, 'footer'>) {
  const {messages} = useLanguage()
  if (entries.length === 0) return null

  return (
    <details className={styles.mobileDisclosure} data-mobile-toc="true">
      <summary className={styles.mobileSummary}>{messages.toc.heading}</summary>
      <NavList aria-label={messages.toc.ariaLabel} className={styles.navList}>
        {entries.map(entry => (
          <NavList.Item className={styles.navItem} data-depth={entry.depth} href={`#${entry.id}`} key={entry.id}>
            <span lang={contentLang}>{entry.text}</span>
          </NavList.Item>
        ))}
      </NavList>
    </details>
  )
}
