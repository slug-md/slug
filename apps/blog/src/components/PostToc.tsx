'use client'

import {NavList} from '@primer/react'
import type {ReactNode} from 'react'
import type {TocEntry} from '../build/types'
import {getMessages} from '../lib/i18n'
import styles from './PostToc.module.css'

interface PostTocProps {
  entries: TocEntry[]
  footer?: ReactNode
  lang?: string
}

export function PostToc({entries, footer, lang}: PostTocProps) {
  if (entries.length === 0) {
    return null
  }
  const messages = getMessages(lang)

  return (
    <aside aria-label={messages.toc.ariaLabel} className={styles.root} data-post-toc="true">
      <div className={styles.tocSection}>
        <h2 className={styles.heading}>{messages.toc.heading}</h2>
        <NavList aria-label={messages.toc.ariaLabel} className={styles.navList}>
          {entries.map(entry => (
            <NavList.Item className={styles.navItem} data-depth={entry.depth} href={`#${entry.id}`} key={entry.id}>
              {entry.text}
            </NavList.Item>
          ))}
        </NavList>
      </div>

      {footer}
    </aside>
  )
}

export function MobilePostToc({entries, lang}: {entries: TocEntry[]; lang?: string}) {
  if (entries.length === 0) {
    return null
  }
  const messages = getMessages(lang)

  return (
    <details className={styles.mobileDisclosure} data-mobile-toc="true">
      <summary className={styles.mobileSummary}>{messages.toc.heading}</summary>
      <NavList aria-label={messages.toc.ariaLabel} className={styles.navList}>
        {entries.map(entry => (
          <NavList.Item className={styles.navItem} data-depth={entry.depth} href={`#${entry.id}`} key={entry.id}>
            {entry.text}
          </NavList.Item>
        ))}
      </NavList>
    </details>
  )
}
