import {createSignal, createMemo, createEffect, For, onSettled} from 'solid-js'
import {Icon} from './Icon'
import type {Store} from './navigation'
import {paginationLabels} from './pagination-labels'
import {archiveIndex} from './archive-index'
import {PAGE_SIZE} from '../src/lib/pagination'
import type {ActivitySummary, Pagination as PageInfo} from './data'
import paging from './Pagination.module.css'
import {useLanguage} from './Language'
import styles from '../src/components/OverviewArchive.module.css'
import home from './Home.module.css'
import {
  activity,
  calendar,
  years,
  rollingStart,
  groupTimeline,
  getTodayInTimezone,
  type TimelineEntry,
  type CalendarCell,
} from '../src/lib/archive'
import {
  formatLocalizedHumanDate,
  formatLocalizedShortMonthDay,
  getLocalizedShortMonths,
  getLocalizedWeekdaysShort,
} from '../src/lib/i18n'
interface OverviewArchiveProps {
  articles: TimelineEntry[]
  readActivity: Store['readActivity']
  summary?: ActivitySummary
  pagination?: PageInfo
  timezone: string
  initialTodayLocalDate: string
}

type Selection = {year: number | null; date: string | null}
interface ArchiveView {
  selection: Selection
  entries: TimelineEntry[]
  limit: number
}

// An expanded timeline must already be in the DOM when the router restores
// scroll on Back. Let its state expire with the originating cached page.
const views = new WeakMap<TimelineEntry[], {view: ArchiveView; unfiltered: TimelineEntry[]}>()

interface TooltipState {
  cell: CalendarCell
  label: string
  left: number
  top: number
  align: 'left' | 'center' | 'right'
}

export function OverviewArchive({
  articles,
  readActivity,
  timezone,
  initialTodayLocalDate,
  summary,
  pagination,
}: OverviewArchiveProps) {
  const ui = useLanguage()
  const days = createMemo(() => getLocalizedWeekdaysShort(ui.lang))
  const [today, setToday] = createSignal(initialTodayLocalDate)
  const [earlierCounts, setEarlierCounts] = createSignal<ReturnType<typeof activity>['countsByDate']>()
  onSettled(() => {
    const local = getTodayInTimezone(timezone)
    // A publication without Git history can use a future post as its build date.
    // In that case restore the real rolling year from the annual files.
    if (!summary || !pagination || rollingStart(local) >= rollingStart(initialTodayLocalDate)) {
      setToday(local)
      return
    }
    const start = rollingStart(local).slice(0, 4)
    const years = summary.years.filter(year => year >= start && year <= local.slice(0, 4))
    const controller = new AbortController()
    void Promise.all(years.map(year => archiveIndex<TimelineEntry>(pagination, year, controller.signal)))
      .then(parts => {
        if (controller.signal.aborted) return
        setEarlierCounts(activity(parts.flat()).countsByDate)
        setToday(local)
      })
      .catch(() => {
        // Offline readers retain the prerendered calendar counts.
      })
    return () => controller.abort()
  })
  const saved = views.get(articles)
  let unfiltered = saved?.unfiltered ?? articles
  const [selection, select] = createSignal<Selection>(saved?.view.selection ?? {year: null, date: null})
  const [failed, setFailed] = createSignal(false)
  const [more, setMore] = createSignal<'idle' | 'loading' | 'error'>('idle')
  const [applied, setApplied] = createSignal<ArchiveView>(
    saved?.view ?? {selection: selection(), entries: articles, limit: PAGE_SIZE},
  )
  function apply(view: ArchiveView) {
    if (pagination) views.set(articles, {view, unfiltered})
    setApplied(view)
  }
  const selectedYear = () => applied().selection.year
  const selectedDate = () => applied().selection.date
  const isFiltered = () => selectedYear() !== null || selectedDate() !== null
  const pending = () => selection() !== applied().selection
  // A selected day also shows earlier events in the active calendar period.
  // Keep the last complete timeline visible until all required years are ready.
  createEffect(selection, next => {
    if (next === applied().selection) return
    setFailed(false)
    setMore('idle')
    const commit = (entries: TimelineEntry[]) =>
      apply({selection: next, entries, limit: next.year || next.date ? PAGE_SIZE : entries.length})
    if (!pagination || !summary || (!next.year && !next.date)) {
      commit(unfiltered)
      return
    }
    // Changing the day in a loaded year doesn't require another download.
    if (next.year && next.year === selectedYear()) {
      commit(applied().entries)
      return
    }
    const lower = next.year ?? Number(rollingStart(today()).slice(0, 4))
    const upper = next.year ?? Number(next.date!.slice(0, 4))
    const range = summary.years
      .filter(year => +year >= lower && +year <= upper)
      .sort()
      .reverse()
    const controller = new AbortController()
    void Promise.all(range.map(year => archiveIndex<TimelineEntry>(pagination, year, controller.signal)))
      .then(parts => {
        if (!controller.signal.aborted) commit(parts.flat())
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  })
  const [dataRevealed, setDataRevealed] = createSignal(isFiltered())
  const [tooltip, setTooltip] = createSignal<TooltipState | null>(null)

  let timelineRef!: HTMLDivElement
  let graphFrameRef!: HTMLDivElement
  let calendarScrollRef!: HTMLDivElement
  createEffect(
    () => [selectedYear(), today()],
    () => {
      calendarScrollRef.scrollLeft = calendarScrollRef.scrollWidth
    },
  )
  const initial = summary
    ? {
        countsByDate: new Map(summary.days.map(([date, count, translations]) => [date, {count, translations}])),
        totalTranslations: summary.translations,
      }
    : activity(articles)
  const {totalTranslations} = initial
  const counts = createMemo(() =>
    selectedYear() === null ? (earlierCounts() ?? initial.countsByDate) : activity(applied().entries).countsByDate,
  )
  const period = createMemo(() =>
    calendar(
      selectedYear() === null ? rollingStart(today()) : selectedYear() + '-01-01',
      selectedYear() === null ? today() : selectedYear() + '-12-31',
      counts(),
      getLocalizedShortMonths(ui.lang),
    ),
  )
  const yearSamples = summary?.years.map(year => ({publishedLocalDate: year + '-01-01'})) ?? articles
  const availableYears = createMemo(() => years(yearSamples, today()))
  const results = createMemo(() => {
    const date = selectedDate()
    const start = rollingStart(today())
    return date
      ? applied().entries.filter(
          entry => entry.publishedLocalDate <= date && (selectedYear() !== null || entry.publishedLocalDate >= start),
        )
      : applied().entries
  })
  const visible = createMemo(() => results().slice(0, applied().limit))
  const timeline = createMemo(() =>
    groupTimeline(visible(), selectedYear(), selectedDate(), rollingStart(today()), ui.lang, ui.messages),
  )
  const labels = () => paginationLabels(ui.locale)
  const total = () =>
    isFiltered() || !pagination ? results().length : pagination.total - (pagination.current - 1) * PAGE_SIZE
  const hasMore = () => visible().length < total()
  const nextPath = () =>
    pagination && !isFiltered() && hasMore()
      ? pagination.directory + '/' + (pagination.current + visible().length / PAGE_SIZE)
      : undefined

  async function showMore(button: HTMLButtonElement, keyboard: boolean) {
    if (pending() || more() === 'loading' || !hasMore()) return
    const view = applied()
    const start = visible().length
    const path = nextPath()
    // A calendar selection already has all of its events locally.
    if (path) {
      setMore('loading')
      try {
        const batch = await readActivity(path, Math.min(PAGE_SIZE, total() - start))
        if (!button.isConnected || selection() !== view.selection) return
        unfiltered = view.entries.concat(batch)
      } catch {
        if (button.isConnected && selection() === view.selection) setMore('error')
        return
      }
      setMore('idle')
    }
    apply({...view, entries: path ? unfiltered : view.entries, limit: start + PAGE_SIZE})
    if (keyboard) {
      requestAnimationFrame(() => {
        if (
          !timelineRef.isConnected ||
          selection() !== view.selection ||
          (document.activeElement !== button && document.activeElement !== document.body)
        )
          return
        const links = timelineRef.querySelectorAll<HTMLAnchorElement>(
          '[data-archive-post] a, [data-archive-translation] a',
        )
        links[start]?.focus()
      })
    }
  }

  const dayHasActivity = () => !selectedDate() || results()[0]?.publishedLocalDate === selectedDate()
  const handleSelectYear = (year: number) => {
    setDataRevealed(true)
    select({year, date: null})
  }

  const handleSelectDate = (date: string) => {
    setDataRevealed(true)
    select({year: selectedYear(), date: selectedDate() === date ? null : date})
  }

  const handleReset = () => select({year: null, date: null})

  const showCellTooltip = (cell: CalendarCell, label: string, target: HTMLElement) => {
    const frame = graphFrameRef
    if (!frame) return
    const frameRect = frame.getBoundingClientRect()
    const cellRect = target.getBoundingClientRect()
    const left = cellRect.left - frameRect.left + cellRect.width / 2
    const top = cellRect.top - frameRect.top
    const align: 'left' | 'center' | 'right' =
      cell.colIndex < 6 ? 'left' : cell.colIndex > period().weeks.length - 7 ? 'right' : 'center'
    setTooltip({cell, label, left, top, align})
  }

  const withTranslations = (text: string, count: number) =>
    count ? text + ' · ' + ui.messages.archive.translations(count) : text

  const calendarHeading = () =>
    selectedYear() !== null
      ? ui.messages.archive.postsInYear(period().periodTotalCount, selectedYear()!)
      : ui.messages.archive.postsInLastYear(period().periodTotalCount)

  const liveAnnouncement = () =>
    selectedDate()
      ? dayHasActivity()
        ? ui.messages.archive.filteredToDate(formatLocalizedHumanDate(selectedDate()!, ui.lang))
        : ui.messages.archive.noPostsOn(formatLocalizedHumanDate(selectedDate()!, ui.lang))
      : selectedYear() !== null
        ? withTranslations(
            ui.messages.archive.filteredToYear(selectedYear()!, period().periodTotalCount),
            period().periodTranslations,
          )
        : pagination
          ? labels().progress(visible().length, total())
          : withTranslations(ui.messages.archive.showingAll(articles.length - totalTranslations), totalTranslations)

  const tooltipAlignClass = () =>
    tooltip()?.align === 'left'
      ? styles.tooltipLeft
      : tooltip()?.align === 'right'
        ? styles.tooltipRight
        : styles.tooltipCenter

  return (
    <div class={styles.root}>
      {/* Activity Graph Section */}
      <section aria-labelledby="activity-graph-heading" class={styles.graphSection}>
        <div class={styles.graphHeaderRow}>
          <h2 class={styles.sectionHeading} data-calendar-heading="true" id="activity-graph-heading">
            {withTranslations(calendarHeading(), period().periodTranslations)}
          </h2>
          {isFiltered() && (
            <button
              class={home.reset}
              type="button"
              data-archive-reset="true"

              onClick={handleReset}
            >
              <Icon name="x" />
              {ui.messages.archive.reset}
            </button>
          )}
        </div>

        <div
          class={styles.graphFrame}
          data-calendar-mode={dataRevealed() ? 'data' : 'doodle'}
          onMouseEnter={() => setDataRevealed(true)}
          onMouseLeave={() => setTooltip(null)}
          ref={element => {
            graphFrameRef = element
          }}
        >
          <div
            class={styles.graphScroller}
            ref={element => {
              calendarScrollRef = element
            }}
          >
            <div class={styles.graphCanvas}>
              <div aria-hidden="true" class={styles.monthRow}>
                {period().monthLabels.map(m => (
                  <span
                    class={styles.monthLabel}

                    style={{'grid-column-start': m.colIndex + 1}}
                  >
                    {m.label}
                  </span>
                ))}
              </div>

              <div class={styles.gridRow}>
                <div aria-hidden="true" class={styles.weekdayColumn}>
                  <span class={styles.weekdayLabel} style={{'grid-row-start': 2}}>
                    {days()[0]}
                  </span>
                  <span class={styles.weekdayLabel} style={{'grid-row-start': 4}}>
                    {days()[1]}
                  </span>
                  <span class={styles.weekdayLabel} style={{'grid-row-start': 6}}>
                    {days()[2]}
                  </span>
                </div>

                <section
                  aria-label={ui.messages.archive.calendarAriaLabel}
                  class={styles.weeksGrid}
                  style={{'grid-template-columns': `repeat(${period().weeks.length}, 11px)`}}
                >
                  {period().weeks.map(week => (
                    <div class={styles.weekColumn}>
                      {week.map(cell => {
                        if (!cell.date) {
                          return <span aria-hidden="true" class={styles.emptyCell} />
                        }
                        const isSelected = () => selectedDate() === cell.date
                        const date = formatLocalizedHumanDate(cell.date, ui.lang)
                        const cellLabel = withTranslations(
                          cell.translations && !cell.count ? date : ui.messages.archive.cellPostsOn(cell.count, date),
                          cell.translations,
                        )

                        return (
                          <button
                            aria-label={cellLabel}
                            aria-pressed={isSelected() ? 'true' : 'false'}
                            class={`${styles.dayCell} ${isSelected() ? styles.dayCellSelected : ''}`}
                            data-calendar-count={cell.count}
                            data-calendar-translations={cell.translations || undefined}
                            data-calendar-date={cell.date}
                            data-doodle={!dataRevealed() && cell.doodleLevel > 0 ? cell.doodleLevel : undefined}
                            data-level={dataRevealed() ? cell.level : 0}

                            onBlur={() => setTooltip(cur => (cur?.cell.date === cell.date ? null : cur))}
                            onClick={() => handleSelectDate(cell.date!)}
                            onFocus={e => {
                              setDataRevealed(true)
                              showCellTooltip(cell, cellLabel, e.currentTarget)
                            }}
                            onMouseEnter={e => {
                              setDataRevealed(true)
                              showCellTooltip(cell, cellLabel, e.currentTarget)
                            }}
                            type="button"
                          />
                        )
                      })}
                    </div>
                  ))}
                </section>
              </div>

              <div aria-hidden="true" class={styles.legendRow}>
                <span>0</span>
                <span class={styles.legendSwatch} data-level="0" />
                <span class={styles.legendSwatch} data-level="1" />
                <span class={styles.legendSwatch} data-level="2" />
                <span class={styles.legendSwatch} data-level="3" />
                <span class={styles.legendSwatch} data-level="4" />
                <span>4+</span>
              </div>
            </div>
          </div>

          {tooltip() && (
            <span
              class={`${styles.tooltip} ${tooltipAlignClass()}`}
              data-calendar-tooltip="true"
              role="tooltip"
              style={{left: tooltip()!.left + 'px', top: tooltip()!.top + 'px'}}
            >
              {tooltip()!.label}
            </span>
          )}
        </div>
      </section>

      {/* Archive Section */}
      <section aria-labelledby="archive-heading" class={styles.archiveSection}>
        <div class={styles.archiveHeaderRow}>
          <h2 class={styles.archiveHeading + ' ' + paging.heading} id="archive-heading" tabindex={-1}>
            {ui.messages.archive.heading}
          </h2>
          {isFiltered() && (
            <button class={styles.resetLinkButton} onClick={handleReset} type="button">
              {ui.messages.archive.showAllPosts}
            </button>
          )}
        </div>

        <p aria-live="polite" class="sr-only" data-archive-status="true">
          {more() === 'loading' ? labels().loading : liveAnnouncement()}
          {isFiltered() && results().length > PAGE_SIZE && ' ' + labels().progress(visible().length, total())}
        </p>

        <div
          ref={element => {
            timelineRef = element
          }}
          class={styles.timelineColumn}
          data-archive-timeline="true"
          aria-busy={(pending() && !failed()) || more() === 'loading' ? 'true' : 'false'}
        >
          {failed() && (
            <div class={styles.emptyNotice} role="status">
              {labels().error}
              <button type="button" class={styles.inlineResetBtn} onClick={() => select({...selection()})}>
                {ui.messages.search.retry}
              </button>
            </div>
          )}
          {articles.length === 0 ? (
            <div class={styles.emptyState} data-archive-empty="true">
              {ui.messages.archive.emptyPosts}
            </div>
          ) : (
            <>
              {selectedDate() && !dayHasActivity() && (
                <div class={styles.emptyNotice} data-archive-day-empty="true">
                  <span>{ui.messages.archive.noPostsOn(formatLocalizedHumanDate(selectedDate()!, ui.lang))}</span>
                  <button class={styles.inlineResetBtn} onClick={handleReset} type="button">
                    {ui.messages.archive.resetFilter}
                  </button>
                </div>
              )}

              {timeline().timelineGroups.length === 0 ? (
                <div class={styles.emptyState} data-archive-empty="true">
                  <p class={styles.emptyStateText}>
                    {selectedYear() !== null
                      ? ui.messages.archive.noPostsInYear(selectedYear()!)
                      : ui.messages.archive.noPostsInPeriod}
                  </p>
                  {isFiltered() && (
                    <button class={styles.resetButton} onClick={handleReset} type="button">
                      {ui.messages.archive.resetFilter}
                    </button>
                  )}
                </div>
              ) : (
                <div class={styles.groupsList}>
                  <For each={timeline().timelineGroups} keyed={group => group.key}>
                    {group => (
                      <section class={styles.timelineGroup}>
                        <h3 class={styles.groupHeading}>
                          <span class={styles.groupHeadingInner}>
                            <span>{group().headingMain}</span>
                            {group().headingMuted && (
                              <span class={styles.groupHeadingMuted}> {group().headingMuted}</span>
                            )}
                          </span>
                        </h3>

                        <div class={styles.timeline}>
                          <For each={group().items}>{post => <TimelineEvent post={post} />}</For>
                        </div>
                      </section>
                    )}
                  </For>
                </div>
              )}
            </>
          )}
          {pagination && (hasMore() || (!isFiltered() && pagination.current > 1)) && (
            <nav class={home.controls} data-pagination="" aria-label={labels().label}>
              {!isFiltered() && pagination.current > 1 && (
                <a
                  class={home.more}
                  rel="prev"
                  href={
                    (pagination.current === 2
                      ? pagination.first
                      : pagination.directory + '/' + (pagination.current - 1)) + '#archive-heading'
                  }
                >
                  {labels().prev}
                </a>
              )}
              {more() === 'error' && <span role="status">{labels().error}</span>}
              {hasMore() &&
                (ui.preference === undefined ? (
                  <a class={home.more} rel="next" href={nextPath() + '#archive-heading'}>
                    {labels().more}
                  </a>
                ) : (
                  <button
                    type="button"
                    class={home.more}
                    data-load-more=""
                    data-next-path={nextPath()}
                    disabled={pending() || more() === 'loading'}
                    onClick={event => void showMore(event.currentTarget, event.detail === 0)}
                  >
                    {more() === 'loading'
                      ? labels().loading
                      : more() === 'error'
                        ? ui.messages.search.retry
                        : labels().more}
                  </button>
                ))}
            </nav>
          )}
        </div>

        {/* Desktop 165px Year Filter Rail */}
        <nav aria-label={ui.messages.archive.yearFilterAriaLabel} class={styles.yearRail}>
          <ul class={styles.yearList}>
            {availableYears().map(year => {
              const active = () => selectedYear() === year
              return (
                <li>
                  <button
                    aria-pressed={active() ? 'true' : 'false'}
                    class={`${styles.yearButton} ${active() ? styles.yearButtonActive : ''}`}
                    data-archive-year={year}
                    onClick={() => handleSelectYear(year)}
                    type="button"
                  >
                    {year}
                  </button>
                </li>
              )
            })}
          </ul>
        </nav>
      </section>
    </div>
  )
}

function TimelineEvent({post}: {post: TimelineEntry}) {
  const ui = useLanguage()
  return (
    <div
      class={home.event}
      data-archive-post={post.translationLabel ? undefined : post.stem}
      data-archive-translation={post.translationLabel ? post.stem : undefined}
    >
      <span class={home.badge}>{post.translationLabel ? <Icon name="globe" /> : <Icon name="flame" />}</span>
      <div class={styles.timelineBody}>
        <div class={styles.timelineEventRow}>
          <span class={styles.eventLabel}>
            {post.translationLabel ? (
              <>
                {ui.messages.archive.addedTranslation} ·{' '}
                <bdi lang={post.lang ?? ui.siteLang}>{post.translationLabel}</bdi>
              </>
            ) : (
              ui.messages.archive.publishedAPost
            )}
          </span>
          <time class={styles.eventDate} datetime={post.publishedAt}>
            {formatLocalizedShortMonthDay(post.publishedLocalDate, ui.lang)}
          </time>
        </div>

        {post.translationLabel ? (
          <a
            class={styles.translationTitle}
            lang={post.lang ?? ui.siteLang}
            hreflang={post.lang ?? ui.siteLang}
            href={post.encodedPath}
          >
            {post.title}
          </a>
        ) : (
          <div class={styles.postCard}>
            <span aria-hidden="true" class={styles.postFileIcon}>
              <Icon name="file" />
            </span>
            <div class={styles.postCardContent} lang={post.lang ?? ui.siteLang}>
              <a class={styles.postCardLink} href={post.encodedPath}>
                {post.title}
              </a>
              <p class={styles.postCardDesc}>{post.description}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
