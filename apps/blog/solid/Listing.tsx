import {createEffect, createMemo, createSignal, For, onSettled, Show} from 'solid-js'
import type {ProjectRecord} from '../src/build/types'
import type {ProjectEntry} from '../src/build/projects'
import {pageSlice} from '../src/lib/pagination'
import type {Content, Post, PostGroup} from './data'
import {archiveIndex} from './archive-index'
import {Pagination} from './Pagination'
import {paginationLabels} from './pagination-labels'
import paging from './Pagination.module.css'
import {articleRoute, siteHref} from '../src/lib/href'
import {formatLocalizedDate} from '../src/lib/i18n'
import {defaultFilters, filterListing, listingEntry, menuOptions, type ListingEntry} from '../src/lib/listing-search'
import type {FilterCounts, SearchMatch} from '../src/lib/search'
import {useLanguage} from './Language'
import {Icon} from './Icon'
import {MarkdownBody} from './MarkdownBody'
import {SearchControls, SearchExcerpt} from './SearchControls'
import {usePagefind} from './usePagefind'
import styles from '../src/components/Listing.module.css'
import meta from '../src/components/RepositoryMeta.module.css'
import topics from '../src/components/TopicPill.module.css'
import controls from './Search.module.css'

export function ProjectLinks(props: {project: ProjectEntry}) {
  const ui = useLanguage()
  const source = () => {
    const {repository, href} = props.project
    return repository?.url !== href ? repository?.url : undefined
  }
  return (
    <Show when={source() || props.project.demo}>
      <div class={styles.actions}>
        {source() && (
          <a class={styles.action} href={source()} target="_blank" rel="noopener noreferrer">
            <Icon name="mark-github" /> {ui.messages.listing.source}
          </a>
        )}
        {props.project.demo && (
          <a class={styles.action} href={props.project.demo} target="_blank" rel="noopener noreferrer">
            <Icon name="link-external" /> {ui.messages.listing.liveDemo}
          </a>
        )}
      </div>
    </Show>
  )
}

export function RepositoryMeta(props: {repo: ProjectRecord}) {
  const ui = useLanguage()
  return (
    <div class={meta.meta}>
      {props.repo.primaryLanguage && (
        <span class={meta.metaItem}>
          <span
            aria-hidden="true"
            class={meta.langDot}
            style={{'background-color': props.repo.primaryLanguage.color ?? 'var(--fgColor-muted)'}}
          />
          <span>{props.repo.primaryLanguage.name}</span>
        </span>
      )}
      {props.repo.stargazerCount > 0 && (
        <a
          aria-label={ui.messages.controls.stars(props.repo.stargazerCount, props.repo.name)}
          class={meta.metaLink}
          href={props.repo.url + '/stargazers'}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon name="star" />
          <span>{props.repo.stargazerCount}</span>
        </a>
      )}
      {props.repo.forkCount > 0 && (
        <a
          aria-label={ui.messages.controls.forks(props.repo.forkCount, props.repo.name)}
          class={meta.metaLink}
          href={props.repo.url + '/forks'}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon name="repo-forked" />
          <span>{props.repo.forkCount}</span>
        </a>
      )}
      {props.repo.license && (
        <span class={meta.metaItem}>
          <Icon name="law" />
          <span>{props.repo.license.name}</span>
        </span>
      )}
    </div>
  )
}

type ListingProps = {lang: string; basePath?: string} & (
  Extract<Content, {kind: 'posts'}> | (Extract<Content, {kind: 'projects'}> & {items: ProjectEntry[]})
)

type Version = {post: Post; lang: string; href: string}
type Row = ListingEntry & ({post: Post; versions: Version[]} | {project: ProjectEntry})

function postRows(items: PostGroup[], lang: string): Row[] {
  return items.map(versions => ({
    ...listingEntry(versions[0]),
    post: versions[0],
    text: versions.map(item => listingEntry(item).text).join(' '),
    tags: [...new Set(versions.flatMap(item => item.tags))],
    versions: versions.map(item => ({
      post: item,
      lang: item.lang ?? lang,
      href: articleRoute(item.stem, item.section),
    })),
  }))
}

function versionFor(versions: Version[], lang: string) {
  const exact = versions.find(version => version.lang === lang)
  if (exact) return exact
  const target = new Intl.Locale(lang).maximize()
  return versions.find(version => {
    const locale = new Intl.Locale(version.lang).maximize()
    return locale.language === target.language && locale.script === target.script
  })
}

function ListingRow(props: {
  row: Row
  basePath: string
  lang: string
  matches?: Map<string, SearchMatch>
  tag: string
  toggle: (value: string) => void
}) {
  const ui = useLanguage()
  const entry = createMemo(() => {
    const row = props.row
    if ('project' in row) return {...row.project, lang: props.lang, readingTime: undefined, tags: row.tags ?? []}
    const {versions} = row
    const preferred = versionFor(versions, ui.lang) ?? versionFor(versions, ui.siteLang) ?? versions[0]
    const choice =
      props.matches && !props.matches.has(preferred.href)
        ? (versions.find(item => props.matches?.has(item.href)) ?? preferred)
        : preferred
    return {...choice.post, href: choice.href, lang: choice.lang}
  })
  const hit = () => props.matches?.get(entry().href)
  const external = () => !entry().href.startsWith('/')
  return (
    <li
      class={styles.item}
      data-post-row={'post' in props.row ? props.row.post.stem : undefined}
      data-project-row={'project' in props.row ? props.row.project.href : undefined}
    >
      <h2 class={styles.title} lang={entry().lang}>
        <a
          class={styles.titleLink}
          href={hit()?.href ?? (external() ? entry().href : siteHref(props.basePath, entry().href))}
          target={external() ? '_blank' : undefined}
          rel={external() ? 'noopener noreferrer' : undefined}
        >
          {entry().title}
        </a>
      </h2>
      <Show when={hit() || entry().description}>
        <p class={styles.summary} lang={entry().lang}>
          <Show when={hit()} fallback={entry().description}>
            {match => <SearchExcerpt excerpt={match().excerpt} fallback={entry().description} />}
          </Show>
        </p>
      </Show>
      <Show when={entry().tags.length > 0}>
        <div class={styles.tags} lang={entry().lang}>
          <For each={entry().tags}>
            {tag => (
              <Show when={ui.preference !== undefined} fallback={<span class={topics.root}>{tag}</span>}>
                <button
                  class={topics.root}
                  type="button"
                  aria-pressed={props.tag === tag ? 'true' : 'false'}
                  onClick={event => {
                    const button = event.currentTarget
                    props.toggle(tag)
                    // WebKit drops focus when a keyed row moves as results expand.
                    if (!event.detail)
                      onSettled(() => {
                        if (button.isConnected && document.activeElement === document.body)
                          button.focus({preventScroll: true})
                      })
                  }}
                >
                  {tag}
                </button>
              </Show>
            )}
          </For>
        </div>
      </Show>
      <Show keyed when={'post' in props.row && props.row.post}>
        {post => (
          <>
            <div class={styles.meta}>
              <span class={styles.metaItem}>
                <Icon name="calendar" />
                <time datetime={post.publishedAt}>
                  {ui.messages.listing.publishedOn(formatLocalizedDate(post.publishedLocalDate, ui.lang))}
                </time>
              </span>
              {post.modifiedLocalDate !== post.publishedLocalDate && (
                <span class={styles.metaItem}>
                  <Icon name="pencil" />
                  <time datetime={post.modifiedAt}>
                    {ui.messages.listing.modifiedOn(formatLocalizedDate(post.modifiedLocalDate, ui.lang))}
                  </time>
                </span>
              )}
              <span class={styles.metaItem}>
                <Icon name="clock" />
                <span>{ui.messages.listing.readingTime(entry().readingTime ?? post.readingTime)}</span>
              </span>
            </div>
            {post.translations && (
              <div class={styles.languages} role="group" aria-label={ui.messages.controls.articleLanguage}>
                <Icon name="globe" />
                <For each={post.translations}>
                  {link => (
                    <a href={siteHref(props.basePath, link.href)} hreflang={link.lang} lang={link.lang} dir="auto">
                      {link.label}
                    </a>
                  )}
                </For>
              </div>
            )}
          </>
        )}
      </Show>
      <Show keyed when={'project' in props.row && props.row.project}>
        {project => (
          <div class={styles.projectMeta}>
            {project.repository && <RepositoryMeta repo={project.repository} />}
            <ProjectLinks project={project} />
          </div>
        )}
      </Show>
    </li>
  )
}

export function Listing(props: ListingProps) {
  const ui = useLanguage()
  const basePath = () => props.basePath ?? ''
  const heading = () => (props.titleKey ? ui.messages.nav[props.titleKey] : props.title)
  const label = () => ui.messages.search.label(heading())
  const section = () => (props.kind === 'posts' ? props.items[0]?.[0]?.section : undefined)
  const facets = () => (props.kind === 'posts' ? props.facets : undefined)
  const pagination = () => (props.kind === 'posts' ? props.pagination : undefined)
  const rows = createMemo<Row[]>(() =>
    props.kind === 'projects'
      ? props.items.map(project => ({...listingEntry(project), project}))
      : postRows(props.items, props.lang),
  )
  const [filters, update] = createSignal(defaultFilters)
  const [page, setPage] = createSignal(1)
  function setFilters(value: Parameters<typeof update>[0]) {
    setPage(1)
    update(value)
  }
  const text = () => (props.kind === 'posts' ? filters().query : '')
  const searching = createMemo(() => !!text().trim())
  const options = createMemo(() => menuOptions(rows(), props.kind, searching(), ui.lang, facets()))

  // Keep unfiltered navigation independent of the section size. A search,
  // filter or custom sort needs the full set of group metadata, once per view.
  const [allRows, setAllRows] = createSignal<Row[]>()
  const [failed, setFailed] = createSignal(false)
  const [retry, setRetry] = createSignal(0)
  const filtered = createMemo(() => {
    const {tag, year, sort} = filters()
    return Boolean(pagination() && (searching() || tag || year || (sort && sort !== 'newest')))
  })
  const pending = createMemo(() => filtered() && !allRows())
  createEffect(
    () => pending() && retry() + 1,
    request => {
      setFailed(false)
      const info = pagination()
      if (!request || !info) return
      const controller = new AbortController()
      void archiveIndex<PostGroup>(info, 'all', controller.signal)
        .then(groups => {
          if (!controller.signal.aborted) setAllRows(postRows(groups, props.lang))
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true)
        })
      return () => controller.abort()
    },
  )
  const byPath = createMemo(() => {
    const map = new Map<string, Row>()
    for (const row of allRows() ?? rows())
      if ('versions' in row) for (const item of row.versions) map.set(item.href, row)
    return map
  })
  const search = usePagefind(() => ({
    basePath: basePath(),
    section: section(),
    query: text(),
    tag: filters().tag,
    year: filters().year,
    sort: filters().sort,
    countFilters: options().countFilters,
  }))
  const matches = createMemo(
    () => search.response && new Map(search.response.hits.map(hit => [hit.path, hit.matches[0]])),
  )
  const listing = createMemo(() => {
    const info = pagination()
    const countsByFilter = facets()
    if (info && countsByFilter && (!filtered() || pending() || (search.loading && !search.response))) {
      const counts: FilterCounts = {
        tag: new Map(countsByFilter.tag).set('', info.total),
        year: new Map(countsByFilter.year).set('', info.total),
      }
      return {results: rows(), counts, total: info.total}
    }
    const response = search.response
    if (!response) {
      const result = filterListing(allRows() ?? rows(), search.loading ? {...filters(), query: ''} : filters(), ui.lang)
      return {...result, total: result.results.length}
    }
    // Multiple translations can match. Preserve the first hit's position and render their row once.
    return {
      results: [...new Set(response.hits.flatMap(hit => byPath().get(hit.path) ?? []))],
      counts: response.filterCounts,
      total: response.count,
    }
  })
  const localPages = () => filtered() && !pending() && !search.response && !search.loading
  const visible = createMemo(() => (localPages() ? pageSlice(listing().results, page()) : listing().results))
  const busy = () => search.loading || (pending() && !failed())
  const retrySearch = () => (failed() ? () => setRetry(n => n + 1) : search.retry)
  const status = () =>
    busy()
      ? ui.messages.search.loading
      : failed()
        ? paginationLabels(ui.locale).error
        : search.retry
          ? ui.messages.search.error
          : ui.messages.search.count(listing().total)
  return (
    <section aria-label={heading()} data-route={props.kind === 'posts' ? 'posts-index' : 'projects'}>
      <header
        class={styles.intro + ' ' + paging.heading}
        id={pagination() ? 'posts-heading' : undefined}
        tabindex={pagination() ? -1 : undefined}
      >
        {(!props.intro || props.intro.headingOnly || props.titleKey) && (
          <h1 class={styles.heading} lang={props.titleKey ? undefined : (props.intro?.lang ?? ui.siteLang)}>
            {heading()}
          </h1>
        )}
        {props.intro && !props.intro.headingOnly && (
          <MarkdownBody class="listing-intro" lang={props.intro.lang ?? ui.siteLang} html={props.intro.html} />
        )}
      </header>
      {rows().length === 0 ? (
        props.kind === 'posts' && (
          <div class={styles.emptyPanel} data-posts-empty="true">
            {ui.messages.listing.emptyPosts}
          </div>
        )
      ) : (
        <>
          <Show when={ui.preference !== undefined}>
            <search class={styles.search} aria-label={label()}>
              <SearchControls
                label={label()}
                placeholder={props.kind === 'projects' ? ui.messages.filters.findProject : label() + '…'}
                query={filters().query}
                onQueryChange={query => setFilters(current => ({...current, query}))}
                onInputFocus={props.kind === 'posts' ? search.preload : undefined}
                menus={options().menus.map(({key, options}) => ({
                  label: ui.messages.filters[key],
                  options,
                  counts: busy() || key === 'sort' ? undefined : listing().counts?.[key],
                  value: filters()[key],
                  onChange: value => setFilters(current => ({...current, [key]: value})),
                }))}
                retry={retrySearch()}
                status={status()}
                onClear={() => setFilters(defaultFilters)}
              />
            </search>
          </Show>
          <Show
            when={listing().results.length > 0}
            fallback={!search.retry && <div class={styles.emptyPanel}>{ui.messages.filters.noMatches}</div>}
          >
            <ul class={styles.root} aria-busy={busy() ? 'true' : 'false'}>
              <For each={visible()}>
                {row => (
                  <ListingRow
                    row={row}
                    basePath={basePath()}
                    lang={props.intro?.lang ?? ui.siteLang}
                    tag={filters().tag}
                    matches={matches()}
                    toggle={tag => setFilters(current => ({...current, tag: current.tag === tag ? '' : tag}))}
                  />
                )}
              </For>
            </ul>
            <Show when={!search.response && !pending() && pagination()}>
              {info => (
                <Pagination
                  page={info()}
                  heading="posts-heading"
                  filtered={localPages() ? {current: page(), total: listing().total, select: setPage} : undefined}
                />
              )}
            </Show>
            <Show when={!pending() && search.more}>
              <button type="button" class={controls.link} onClick={() => search.more?.()}>
                {ui.messages.search.more}
              </button>
            </Show>
          </Show>
        </>
      )}
    </section>
  )
}
