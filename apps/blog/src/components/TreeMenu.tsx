'use client'

import Link from 'next/link'
import {type ReactNode, useEffect, useRef} from 'react'
import type {MenuItem} from '../lib/tree-navigation'
import {useLanguage} from './LanguageProvider'
import styles from './TreePage.module.css'

function Branch({item, current}: {item: MenuItem; current: string}) {
  const link = (
    <Link
      prefetch={false}
      className={styles.branchLink}
      href={item.href}
      aria-current={item.href === current ? 'page' : undefined}
    >
      {item.title}
    </Link>
  )
  if (!item.children?.length) return link
  return (
    <details open={current.startsWith(item.href)}>
      <summary className={styles.summary}>{link}</summary>
      <ul className={styles.branches}>
        {item.children.map(child => (
          <li key={child.href}>
            <Branch item={child} current={current} />
          </li>
        ))}
      </ul>
    </details>
  )
}

export function TreeMenu({root, current}: {root: MenuItem; current: string}) {
  const menu = useRef<HTMLElement>(null)
  useEffect(() => {
    const container = menu.current
    if (!container) return
    const reveal = () => {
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
  }, [current])

  return (
    <nav aria-label={root.title} className={styles.menu} ref={menu}>
      <Branch key={current} item={root} current={current} />
    </nav>
  )
}

export function TreeLabel({name}: {name: 'contents' | 'previous' | 'next'}) {
  return useLanguage().messages.tree[name]
}

export function TreeNav({label, children}: {label: 'breadcrumbs' | 'contents'; children: ReactNode}) {
  const {messages} = useLanguage()
  return (
    <nav className={label === 'breadcrumbs' ? styles.crumbs : styles.pager} aria-label={messages.tree[label]}>
      {children}
    </nav>
  )
}
