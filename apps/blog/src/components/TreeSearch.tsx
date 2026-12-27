'use client'

import {SearchIcon} from '@primer/octicons-react'
import {TextInput} from '@primer/react'
import Link from 'next/link'
import {useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {contentRouteKey} from '../lib/href'
import {getMessages} from '../lib/i18n'
import {searchTree, type SearchEntry} from '../lib/search'
import styles from './TreeSearch.module.css'

const subscribe = () => () => {}
const client = () => true
const server = () => false

export function TreeSearch({url, lang, title}: {url: string; lang: string; title: string}) {
  const ready = useSyncExternalStore(subscribe, client, server)
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState<SearchEntry[]>()
  const [failed, setFailed] = useState(false)
  const [limit, setLimit] = useState(10)
  const loading = useRef(false)
  const messages = getMessages(lang).search
  const results = useMemo(() => (entries ? searchTree(entries, query) : []), [entries, query])

  async function loadIndex() {
    if (loading.current || entries) return
    loading.current = true
    setFailed(false)
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error('Search index unavailable')
      const data: SearchEntry[] = await response.json()
      if (
        !Array.isArray(data) ||
        !data.every(
          item =>
            typeof item.title === 'string' &&
            typeof item.text === 'string' &&
            typeof item.href === 'string' &&
            /^\/[^/]/.test(item.href) &&
            contentRouteKey(item.href.slice(1).replace(/\/$/, '').split('/')) !== undefined,
        )
      ) {
        throw new Error('Invalid search index')
      }
      setEntries(data)
    } catch {
      setFailed(true)
    } finally {
      loading.current = false
    }
  }

  if (!ready) return null
  const label = messages.label(title)
  return (
    <form
      className={styles.search}
      role="search"
      aria-label={label}
      onSubmit={event => {
        event.preventDefault()
        event.currentTarget.querySelector<HTMLAnchorElement>('a')?.click()
      }}
    >
      <TextInput
        type="search"
        block
        leadingVisual={SearchIcon}
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={event => {
          const value = event.target.value
          setQuery(value)
          setLimit(10)
          if (value.trim()) void loadIndex()
        }}
      />
      {query.trim() && (
        <div className={styles.results}>
          <div role="status" className={styles.status}>
            {failed ? messages.error : !entries ? messages.loading : messages.count(results.length)}
          </div>
          {failed && (
            <button type="button" className={styles.more} onClick={loadIndex}>
              {messages.retry}
            </button>
          )}
          {results.slice(0, limit).map(item => (
            <Link
              className={styles.result}
              key={item.href}
              href={item.href}
              prefetch={false}
              onClick={() => setQuery('')}
            >
              <strong>{item.title}</strong>
              <span className={styles.path}>{decodeURIComponent(item.href)}</span>
              {item.snippet && item.snippet !== item.title && <span className={styles.snippet}>{item.snippet}</span>}
            </Link>
          ))}
          {results.length > limit && (
            <button type="button" className={styles.more} onClick={() => setLimit(limit + 10)}>
              {messages.more}
            </button>
          )}
        </div>
      )}
    </form>
  )
}
