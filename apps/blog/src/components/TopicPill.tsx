'use client'

import {createContext, useContext} from 'react'
import styles from './TopicPill.module.css'

// The same tag can occur in many server-rendered rows of a listing.
export const TagFilterContext = createContext<{
  active: string
  toggle: (tag: string) => void
} | null>(null)

export function TopicPill({label}: {label: string}) {
  const filter = useContext(TagFilterContext)
  if (!filter) return <span className={styles.root}>{label}</span>

  return (
    <button
      type="button"
      className={styles.root}
      aria-pressed={filter.active === label}
      onClick={() => filter.toggle(label)}
    >
      {label}
    </button>
  )
}
