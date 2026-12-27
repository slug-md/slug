'use client'

import {useEffect, useRef, useState, type KeyboardEvent} from 'react'
import {HashIcon} from '@primer/octicons-react'
import {useLanguage} from './LanguageProvider'
import {SearchControls, useSearchReady} from './SearchControls'
import {SearchExcerpt} from './SearchExcerpt'
import {usePagefind} from './usePagefind'
import styles from './DocumentSearch.module.css'

const folderFilters = ['folder'] as const

interface DocumentSearchProps {
  basePath: string
  section?: string
  pageCount?: number
  title?: string
  folders?: {label: string; value: string; count: number}[]
  onClose?: () => void
}

export function DocumentSearch({basePath, section, pageCount, title, folders, onClose}: DocumentSearchProps) {
  const ready = useSearchReady()
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState('')
  const {search: messages, filters} = useLanguage().messages
  const options = folders?.length ? [{value: '', label: filters.all, count: pageCount ?? 0}, ...folders] : undefined
  const searching = Boolean(query.trim())
  const {response, loading, retry, more, preload} = usePagefind(basePath, section, query, {
    folder,
    includeSections: true,
    countFilters: options && searching ? folderFilters : undefined,
  })
  const counts =
    options && !searching
      ? new Map(options.map(item => [item.value, item.count]))
      : !loading
        ? response?.filterCounts?.folder
        : undefined
  const results = useRef<HTMLDivElement>(null)
  const submitted = useRef(false)
  // Enter may arrive while the index is still loading. Never follow a previous query's result.
  useEffect(() => {
    submitted.current = false
  }, [query, folder])
  useEffect(() => {
    if (loading || !submitted.current) return
    submitted.current = false
    results.current?.querySelector('a')?.click()
  }, [loading])

  function clear() {
    setQuery('')
    setFolder('')
  }

  function moveFocus(event: KeyboardEvent<HTMLInputElement | HTMLAnchorElement | HTMLButtonElement>) {
    if (loading || event.nativeEvent.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    const target = event.currentTarget
    const down = event.key === 'ArrowDown'
    const items = Array.from(results.current?.querySelectorAll<HTMLElement>('a, button') ?? [])
    if (!items.length || (!down && target instanceof HTMLInputElement)) return
    event.preventDefault()
    const next = items.indexOf(target) + (down ? 1 : -1)
    if (next < 0) target.closest('form')?.querySelector('input')?.focus()
    else items[next]?.focus()
  }

  if (!ready) return null
  const label = title ? messages.label(title) : messages.site
  return (
    <form
      className={onClose ? styles.modal : styles.search}
      role="search"
      aria-label={label}
      onSubmit={event => {
        event.preventDefault()
        if (loading) submitted.current = true
        else results.current?.querySelector('a')?.click()
      }}
    >
      <SearchControls
        showIcon
        label={label}
        query={query}
        onQueryChange={setQuery}
        onInputFocus={preload}
        onInputKeyDown={moveFocus}
        menus={
          options
            ? [
                {
                  label: filters.folder,
                  options,
                  counts,
                  value: folder,
                  onChange: setFolder,
                },
              ]
            : []
        }
        status={loading ? messages.loading : retry ? messages.error : response ? messages.count(response.count) : ''}
        retry={retry}
        retryLabel={messages.retry}
        clearLabel={filters.clear}
        onClear={clear}
        close={onClose && {label: messages.close, onClick: onClose}}
      />
      {response && response.hits.length > 0 && (
        <div ref={results} className={styles.results} key={response.request.query} aria-busy={loading}>
          {response.hits.map(item => (
            <div key={item.path} className={styles.page} role="group" aria-label={item.title}>
              {item.matches.map((match, index) => (
                // The page title opens the best match. Each section has one native
                // link so the browser can process its text fragment on navigation.
                <a
                  className={styles.result}
                  key={match.href}
                  href={match.href}
                  onKeyDown={moveFocus}
                  onClick={onClose ?? clear}
                >
                  {index === 0 && (
                    <>
                      <strong className={styles.title}>
                        {item.title}
                        {item.matches.length === 1 && match.heading && ' › ' + match.heading}
                      </strong>
                      <span className={styles.path}>{decodeURIComponent(item.path)}</span>
                    </>
                  )}
                  {item.matches.length > 1 ? (
                    <span className={styles.section}>
                      <HashIcon className={styles.icon} />
                      <strong>{match.heading ?? messages.introduction}</strong>
                      <SearchExcerpt excerpt={match.excerpt} />
                    </span>
                  ) : (
                    <SearchExcerpt excerpt={match.excerpt} />
                  )}
                </a>
              ))}
            </div>
          ))}
          {more && (
            <button type="button" className={styles.more} onClick={more} onKeyDown={moveFocus}>
              {messages.more}
            </button>
          )}
        </div>
      )}
    </form>
  )
}
