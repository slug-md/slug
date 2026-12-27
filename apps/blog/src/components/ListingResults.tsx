'use client'

import {createContext, useContext, useMemo, useState, type ReactNode} from 'react'
import {Button, Link} from '@primer/react'
import type {SearchMatch} from '../lib/search'
import {NextPrimerLink} from './NextPrimerLink'
import {usePagefind} from './usePagefind'
import {SearchExcerpt} from './SearchExcerpt'
import {getMessages} from '../lib/i18n'
import type {Section} from '../build/sections'
import {useLanguage} from './LanguageProvider'
import {defaultFilters, filterListing, type ListingEntry, type MenuKey} from '../lib/listing-search'
import {SearchControls, useSearchReady, type SearchMenu} from './SearchControls'
import {TagFilterContext} from './TopicPill'
import styles from './Listing.module.css'

interface ListingResultsProps {
  kind: 'posts' | 'projects'
  title: string
  titleKey?: Section['titleKey']
  basePath?: string
  section?: string
  items: (ListingEntry & {href: string; alternateHrefs?: string[]; row: ReactNode})[]
}

function menuOptions(items: ListingEntry[], kind: ListingResultsProps['kind'], searching: boolean, lang?: string) {
  const {filters: labels, listing} = getMessages(lang)
  const all = {value: '', label: labels.all}
  const byName = new Intl.Collator(lang, {sensitivity: 'base', numeric: true}).compare
  const values = (entries: string[]) => [...new Set(entries)].sort(byName).map(value => ({value, label: value}))
  const menus: {key: MenuKey; options: SearchMenu['options']}[] = []
  const tags = values(items.flatMap(item => item.tags ?? []))
  if (kind === 'projects') {
    const types = new Set(items.flatMap(item => item.types ?? []))
    const choices = Array.from(types, value => ({value, label: value === 'demo' ? listing.liveDemo : labels[value]}))
    menus.push({key: 'type', options: [all, ...choices]})
    const languages = values(items.flatMap(item => (item.language ? [item.language] : [])))
    if (languages.length) menus.push({key: 'language', options: [all, ...languages]})
    if (tags.length) menus.push({key: 'tag', options: [all, ...tags]})
    const sorts = [
      {value: '', label: labels.defaultOrder},
      {value: 'name', label: labels.name},
    ]
    if (types.has('repositories')) {
      sorts.push({value: 'updated', label: labels.updated}, {value: 'stars', label: labels.stars})
    }
    menus.push({key: 'sort', options: sorts})
  } else {
    if (tags.length) menus.push({key: 'tag', options: [all, ...tags]})
    const years = values(items.flatMap(item => (item.year ? [item.year] : []))).reverse()
    if (years.length > 1) menus.push({key: 'year', options: [all, ...years]})
    menus.push({
      key: 'sort',
      options: [
        ...(searching ? [{value: '', label: labels.bestMatch}] : []),
        {value: 'newest', label: labels.newest},
        {value: 'oldest', label: labels.oldest},
        {value: 'updated', label: labels.updated},
        {value: 'name', label: labels.title},
      ],
    })
  }
  const countFilters = searching ? menus.flatMap(({key}) => (key === 'tag' || key === 'year' ? [key] : [])) : undefined
  return {menus, countFilters}
}

const Matches = createContext<Map<string, SearchMatch> | undefined>(undefined)

export function useListingMatches() {
  return useContext(Matches)
}

export function ListingText({
  href,
  title,
  description,
  lang,
}: {
  href: string
  title: string
  description?: string
  lang: string
}) {
  const hit = useListingMatches()?.get(href)
  return (
    <>
      <h2 className={styles.title} lang={lang}>
        {hit ? (
          <Link className={styles.titleLink} href={hit.href}>
            {title}
          </Link>
        ) : href.startsWith('/') ? (
          <NextPrimerLink className={styles.titleLink} href={href}>
            {title}
          </NextPrimerLink>
        ) : (
          <Link className={styles.titleLink} href={href} target="_blank" rel="noopener noreferrer">
            {title}
          </Link>
        )}
      </h2>
      {hit ? (
        <p className={styles.summary} lang={lang}>
          <SearchExcerpt excerpt={hit.excerpt} fallback={description} />
        </p>
      ) : description ? (
        <p className={styles.summary} lang={lang}>
          {description}
        </p>
      ) : null}
    </>
  )
}

export function ListingResults({kind, title, titleKey, items, basePath = '', section}: ListingResultsProps) {
  const ready = useSearchReady()
  const {lang, messages} = useLanguage()
  const {filters: labels, search} = messages
  const [filters, setFilters] = useState(defaultFilters)
  const fullTextQuery = kind === 'posts' ? filters.query : ''
  const searching = Boolean(fullTextQuery.trim())
  const {menus, countFilters} = useMemo(() => menuOptions(items, kind, searching, lang), [items, kind, searching, lang])
  const tagFilter = useMemo(
    () => ({
      active: filters.tag,
      toggle: (tag: string) => setFilters(current => ({...current, tag: current.tag === tag ? '' : tag})),
    }),
    [filters.tag],
  )
  const {response, loading, retry, more, preload} = usePagefind(basePath, section, fullTextQuery, {
    ...filters,
    countFilters,
  })
  // The search index has one URL per translation. Each points to the same archive row.
  const rows = useMemo(() => {
    const byHref = new Map<string, (typeof items)[number]>()
    for (const item of items) {
      byHref.set(item.href, item)
      for (const href of item.alternateHrefs ?? []) byHref.set(href, item)
    }
    return byHref
  }, [items])
  const matches = useMemo(() => response && new Map(response.hits.map(hit => [hit.path, hit.matches[0]])), [response])
  // On the first search keep the filtered listing until Pagefind has results. A failed
  // lookup still falls back to matching the locally available metadata.
  const {results, counts} = response
    ? {
        results: Array.from(new Set(response.hits.flatMap(hit => rows.get(hit.path) ?? []))),
        counts: response.filterCounts,
      }
    : filterListing(items, loading ? {...filters, query: ''} : filters, lang)
  const label = search.label(titleKey ? messages.nav[titleKey] : title)

  return (
    <>
      {ready && (
        <search className={styles.search} aria-label={label}>
          <SearchControls
            label={label}
            placeholder={kind === 'projects' ? labels.findProject : label + '…'}
            query={filters.query}
            onQueryChange={query => setFilters({...filters, query})}
            onInputFocus={kind === 'posts' ? preload : undefined}
            menus={menus.map(({key, options}) => ({
              label: labels[key],
              options,
              counts: loading || key === 'sort' ? undefined : counts?.[key],
              value: filters[key],
              onChange: value => setFilters({...filters, [key]: value}),
            }))}
            status={loading ? search.loading : retry ? search.error : search.count(response?.count ?? results.length)}
            retry={retry}
            retryLabel={search.retry}
            clearLabel={labels.clear}
            onClear={() => setFilters(defaultFilters)}
          />
        </search>
      )}
      {results.length ? (
        <TagFilterContext.Provider value={ready ? tagFilter : null}>
          <Matches.Provider value={matches}>
            <ul className={styles.root} aria-busy={loading}>
              {results.map(item => item?.row)}
            </ul>
          </Matches.Provider>
          {more && (
            <Button variant="invisible" type="button" onClick={more}>
              {search.more}
            </Button>
          )}
        </TagFilterContext.Provider>
      ) : (
        !retry && <div className={styles.emptyPanel}>{labels.noMatches}</div>
      )}
    </>
  )
}
