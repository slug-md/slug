'use client'

import {FileIcon, FlameIcon, GlobeIcon, XIcon} from '@primer/octicons-react'
import {Button, Timeline} from '@primer/react'
import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import type {ArticleSummary} from '../build/types'
import {articleRoute} from '../lib/href'
import {
  formatLocalizedHumanDate,
  formatLocalizedMonthYear,
  formatLocalizedShortMonthDay,
  getLocalizedShortMonths,
  getLocalizedWeekdaysShort,
} from '../lib/i18n'
import {NextPrimerLink} from './NextPrimerLink'
import {useLanguage} from './LanguageProvider'
import styles from './OverviewArchive.module.css'

const noopSubscribe = () => () => {}

export type TimelineEntry = Pick<
  ArticleSummary,
  'lang' | 'stem' | 'section' | 'encodedPath' | 'title' | 'publishedAt' | 'publishedLocalDate'
> & {description?: string; translationLabel?: string}

interface OverviewArchiveProps {
  articles: TimelineEntry[]
  timezone: string
  initialTodayLocalDate: string
}

// Iconic 7x53 "</> WITH ♥" pixel-art doodle (1 = blue, 2 = peach, 3 = red)
// prettier-ignore
/* eslint-disable no-sparse-arrays */
const DOODLE_MATRIX: Array<Array<number | undefined>> = [
  [  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ],
  [  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  ,  , 2,  ,  ,  , 2,  ,  ,  ,  ,  ,  ,  , 3, 3,  , 3, 3,  ,  ,  ,  ],
  [  ,  ,  ,  , 1,  ,  ,  ,  ,  ,  , 1,  ,  , 1,  ,  ,  ,  ,  , 2,  ,  ,  , 2,  ,  , 2, 2,  ,  , 2, 2, 2,  ,  , 2, 2, 2,  ,  ,  ,  , 3, 3, 3, 3, 3, 3, 3,  ,  ,  ],
  [  ,  ,  , 1,  ,  ,  ,  ,  ,  , 1,  ,  ,  ,  , 1,  ,  ,  ,  , 2,  , 2,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  , 2,  ,  ,  , 3, 3, 3, 3, 3, 3, 3,  ,  ,  ],
  [  ,  , 1,  ,  ,  ,  ,  ,  , 1,  ,  ,  ,  ,  ,  , 1,  ,  ,  , 2,  , 2,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  , 2,  ,  ,  ,  , 3, 3, 3, 3, 3,  ,  ,  ,  ],
  [  ,  ,  , 1,  ,  ,  ,  , 1,  ,  ,  ,  ,  ,  , 1,  ,  ,  ,  , 2,  , 2,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  ,  , 2,  ,  , 2,  ,  ,  ,  ,  , 3, 3, 3,  ,  ,  ,  ,  ],
  [  ,  ,  ,  , 1,  ,  , 1,  ,  ,  ,  ,  ,  , 1,  ,  ,  ,  ,  ,  , 2,  , 2,  ,  ,  , 2, 2, 2,  ,  ,  , 2, 2,  , 2,  ,  , 2,  ,  ,  ,  ,  ,  , 3,  ,  ,  ,  ,  ,  ],
]
/* eslint-enable no-sparse-arrays */

function parseDateParts(ymd: string): {year: number; month: number; day: number} {
  const [y, m, d] = ymd.split('-').map(Number)
  return {year: y || 1970, month: m || 1, day: d || 1}
}

function toUtcDate(ymd: string): Date {
  const {year, month, day} = parseDateParts(ymd)
  return new Date(Date.UTC(year, month - 1, day))
}

function formatYmdUtc(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0')
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function addDays(ymd: string, deltaDays: number): string {
  const dt = toUtcDate(ymd)
  dt.setUTCDate(dt.getUTCDate() + deltaDays)
  return formatYmdUtc(dt)
}

function getTodayInTimezone(timeZone: string): string {
  if (timeZone === 'UTC') {
    return formatYmdUtc(new Date())
  }
  const offsetMatch = /^([+-])(\d{2}):(\d{2})$/.exec(timeZone)
  if (offsetMatch) {
    const sign = offsetMatch[1] === '-' ? -1 : 1
    const minutes = sign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]))
    return formatYmdUtc(new Date(Date.now() + minutes * 60_000))
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const y = parts.find(p => p.type === 'year')?.value ?? '1970'
  const m = parts.find(p => p.type === 'month')?.value ?? '01'
  const d = parts.find(p => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

interface CalendarCell {
  date: string | null
  count: number
  translations: number
  level: 0 | 1 | 2 | 3 | 4
  doodleLevel: 0 | 1 | 2 | 3
  colIndex: number
  rowIndex: number
}

function computeDoodleLevel(col: number, row: number): 0 | 1 | 2 | 3 {
  const val = DOODLE_MATRIX[row]?.[col]
  if (val === 1 || val === 2 || val === 3) return val
  return 0
}

interface TimelineGroup {
  key: string
  headingMain: string
  headingMuted?: string
  items: TimelineEntry[]
}

interface TooltipState {
  cell: CalendarCell
  label: string
  left: number
  top: number
  align: 'left' | 'center' | 'right'
}

export function OverviewArchive({articles, timezone, initialTodayLocalDate}: OverviewArchiveProps) {
  const {messages, lang, siteLang} = useLanguage()
  const monthShort = useMemo(() => getLocalizedShortMonths(lang), [lang])
  const [monLabel, wedLabel, friLabel] = useMemo(() => getLocalizedWeekdaysShort(lang), [lang])
  const todayLocalDate = useSyncExternalStore(
    noopSubscribe,
    () => getTodayInTimezone(timezone),
    () => initialTodayLocalDate,
  )
  const [selectedYear, setSelectedYear] = useState<number | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [dataRevealed, setDataRevealed] = useState(false)
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

  const graphFrameRef = useRef<HTMLDivElement | null>(null)
  const calendarScrollRef = useRef<HTMLDivElement | null>(null)

  // Scroll calendar container to recent activity (right edge) on mount & period changes
  useEffect(() => {
    const scroller = calendarScrollRef.current
    if (scroller) {
      scroller.scrollLeft = scroller.scrollWidth
    }
  }, [selectedYear, todayLocalDate])

  // A translation is activity on its own publication date, without adding a second post.
  const {countsByDate, totalTranslations} = useMemo(() => {
    const countsByDate = new Map<string, {count: number; translations: number}>()
    let totalTranslations = 0
    for (const entry of articles) {
      const day = countsByDate.get(entry.publishedLocalDate) ?? {count: 0, translations: 0}
      if (entry.translationLabel) {
        day.translations++
        totalTranslations++
      } else {
        day.count++
      }
      countsByDate.set(entry.publishedLocalDate, day)
    }
    return {countsByDate, totalTranslations}
  }, [articles])

  const todayYear = parseDateParts(todayLocalDate).year

  // Rolling calendar starts on the Sunday 52 weeks before today's week and ends on todayLocalDate
  const rollingStartDate = useMemo(() => {
    const todayUtc = toUtcDate(todayLocalDate)
    const dayOfWeek = todayUtc.getUTCDay() // 0 = Sun
    return addDays(todayLocalDate, -(52 * 7 + dayOfWeek))
  }, [todayLocalDate])

  const rangeStart = selectedYear !== null ? `${selectedYear}-01-01` : rollingStartDate
  const rangeEnd = selectedYear !== null ? `${selectedYear}-12-31` : todayLocalDate

  // Build calendar columns (weeks Sun..Sat) and month labels
  const {weeks, monthLabels, periodTotalCount, periodTranslations} = useMemo(() => {
    const startUtc = toUtcDate(rangeStart)
    const endUtc = toUtcDate(rangeEnd)

    const gridStartUtc = new Date(startUtc)
    gridStartUtc.setUTCDate(gridStartUtc.getUTCDate() - gridStartUtc.getUTCDay())

    const gridEndUtc = new Date(endUtc)
    gridEndUtc.setUTCDate(gridEndUtc.getUTCDate() + (6 - gridEndUtc.getUTCDay()))

    const builtWeeks: CalendarCell[][] = []
    const builtMonthLabels: Array<{colIndex: number; label: string}> = []
    let lastLabeledMonth = -1
    let totalInPeriod = 0
    let periodTranslations = 0

    const cursor = new Date(gridStartUtc)
    let colIdx = 0
    while (cursor <= gridEndUtc) {
      const week: CalendarCell[] = []
      let weekFirstInRangeMonth: number | null = null

      for (let rowIdx = 0; rowIdx < 7; rowIdx++) {
        const ymd = formatYmdUtc(cursor)
        const inRange = ymd >= rangeStart && ymd <= rangeEnd
        if (inRange) {
          if (weekFirstInRangeMonth === null && cursor.getUTCDate() <= 7) {
            weekFirstInRangeMonth = cursor.getUTCMonth()
          }
          const {count = 0, translations = 0} = countsByDate.get(ymd) ?? {}
          totalInPeriod += count
          periodTranslations += translations
          const level = Math.min(4, count + translations) as 0 | 1 | 2 | 3 | 4
          week.push({
            date: ymd,
            count,
            translations,
            level,
            doodleLevel: computeDoodleLevel(colIdx, rowIdx),
            colIndex: colIdx,
            rowIndex: rowIdx,
          })
        } else {
          week.push({
            date: null,
            count: 0,
            translations: 0,
            level: 0,
            doodleLevel: 0,
            colIndex: colIdx,
            rowIndex: rowIdx,
          })
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1)
      }

      if (weekFirstInRangeMonth !== null && weekFirstInRangeMonth !== lastLabeledMonth) {
        builtMonthLabels.push({colIndex: colIdx, label: monthShort[weekFirstInRangeMonth] ?? ''})
        lastLabeledMonth = weekFirstInRangeMonth
      }

      builtWeeks.push(week)
      colIdx += 1
    }

    return {weeks: builtWeeks, monthLabels: builtMonthLabels, periodTotalCount: totalInPeriod, periodTranslations}
  }, [rangeStart, rangeEnd, countsByDate, monthShort])

  // Year list: from max(todayYear, latest post year) down to earliest post year, including empty years
  const availableYears = useMemo(() => {
    if (articles.length === 0) return [todayYear]
    let minYear = todayYear
    let maxYear = todayYear
    for (const a of articles) {
      const y = parseDateParts(a.publishedLocalDate).year
      if (y < minYear) minYear = y
      if (y > maxYear) maxYear = y
    }
    const years: number[] = []
    for (let y = maxYear; y >= minYear; y--) {
      years.push(y)
    }
    return years
  }, [articles, todayYear])

  // Build archive timeline groups according to active filter state
  const {timelineGroups, selectedDayHasActivity} = useMemo(() => {
    // 1. Initial unfiltered state: show ALL admitted posts (including future-dated posts)
    if (selectedYear === null && selectedDate === null) {
      const byMonth = new Map<string, TimelineEntry[]>()
      for (const article of articles) {
        const ym = article.publishedLocalDate.slice(0, 7)
        const list = byMonth.get(ym) ?? []
        list.push(article)
        byMonth.set(ym, list)
      }
      const groups: TimelineGroup[] = Array.from(byMonth.entries()).map(([ym, items]) => {
        const {monthName, year} = formatLocalizedMonthYear(ym, lang)
        return {key: ym, headingMain: monthName, headingMuted: year, items}
      })
      return {timelineGroups: groups, selectedDayHasActivity: true}
    }

    // 2. Filtered by year and/or day
    const lowerBound = selectedYear !== null ? `${selectedYear}-01-01` : rollingStartDate
    const upperBound = selectedDate ?? `${selectedYear}-12-31`

    const matching = articles.filter(a => a.publishedLocalDate >= lowerBound && a.publishedLocalDate <= upperBound)

    if (selectedDate !== null) {
      const onSelectedDay = matching.filter(a => a.publishedLocalDate === selectedDate)
      const earlier = matching.filter(a => a.publishedLocalDate < selectedDate)

      const groups: TimelineGroup[] = []
      if (onSelectedDay.length > 0) {
        groups.push({
          key: `day-${selectedDate}`,
          headingMain: formatLocalizedHumanDate(selectedDate, lang),
          items: onSelectedDay,
        })
      }

      const selectedYm = selectedDate.slice(0, 7)
      const byMonth = new Map<string, TimelineEntry[]>()
      for (const article of earlier) {
        const ym = article.publishedLocalDate.slice(0, 7)
        const list = byMonth.get(ym) ?? []
        list.push(article)
        byMonth.set(ym, list)
      }

      for (const [ym, items] of byMonth.entries()) {
        const {monthName, year} = formatLocalizedMonthYear(ym, lang)
        groups.push({
          key: `month-${ym}`,
          headingMain: ym === selectedYm ? messages.archive.earlierIn(monthName) : monthName,
          headingMuted: year,
          items,
        })
      }

      return {timelineGroups: groups, selectedDayHasActivity: onSelectedDay.length > 0}
    }

    // Year selected, no specific day
    const byMonth = new Map<string, TimelineEntry[]>()
    for (const article of matching) {
      const ym = article.publishedLocalDate.slice(0, 7)
      const list = byMonth.get(ym) ?? []
      list.push(article)
      byMonth.set(ym, list)
    }
    const groups: TimelineGroup[] = Array.from(byMonth.entries()).map(([ym, items]) => {
      const {monthName, year} = formatLocalizedMonthYear(ym, lang)
      return {key: ym, headingMain: monthName, headingMuted: year, items}
    })
    return {timelineGroups: groups, selectedDayHasActivity: true}
  }, [articles, selectedYear, selectedDate, rollingStartDate, lang, messages])

  const isFiltered = selectedYear !== null || selectedDate !== null

  const handleSelectYear = (year: number) => {
    setDataRevealed(true)
    setSelectedYear(year)
    setSelectedDate(null)
  }

  const handleSelectDate = (date: string) => {
    setDataRevealed(true)
    setSelectedDate(prev => (prev === date ? null : date))
  }

  const handleReset = () => {
    setSelectedYear(null)
    setSelectedDate(null)
  }

  const showCellTooltip = (cell: CalendarCell, label: string, target: HTMLElement) => {
    const frame = graphFrameRef.current
    if (!frame) return
    const frameRect = frame.getBoundingClientRect()
    const cellRect = target.getBoundingClientRect()
    const left = cellRect.left - frameRect.left + cellRect.width / 2
    const top = cellRect.top - frameRect.top
    const align: 'left' | 'center' | 'right' =
      cell.colIndex < 6 ? 'left' : cell.colIndex > weeks.length - 7 ? 'right' : 'center'
    setTooltip({cell, label, left, top, align})
  }

  const withTranslations = (text: string, count: number) =>
    count ? text + ' · ' + messages.archive.translations(count) : text

  const calendarHeading =
    selectedYear !== null
      ? messages.archive.postsInYear(periodTotalCount, selectedYear)
      : messages.archive.postsInLastYear(periodTotalCount)

  const liveAnnouncement = selectedDate
    ? selectedDayHasActivity
      ? messages.archive.filteredToDate(formatLocalizedHumanDate(selectedDate, lang))
      : messages.archive.noPostsOn(formatLocalizedHumanDate(selectedDate, lang))
    : selectedYear !== null
      ? withTranslations(messages.archive.filteredToYear(selectedYear, periodTotalCount), periodTranslations)
      : withTranslations(messages.archive.showingAll(articles.length - totalTranslations), totalTranslations)

  const tooltipAlignClass =
    tooltip?.align === 'left'
      ? styles.tooltipLeft
      : tooltip?.align === 'right'
        ? styles.tooltipRight
        : styles.tooltipCenter

  return (
    <div className={styles.root}>
      {/* Activity Graph Section */}
      <section aria-labelledby="activity-graph-heading" className={styles.graphSection}>
        <div className={styles.graphHeaderRow}>
          <h2 className={styles.sectionHeading} data-calendar-heading="true" id="activity-graph-heading">
            {withTranslations(calendarHeading, periodTranslations)}
          </h2>
          {isFiltered && (
            <Button
              data-archive-reset="true"
              leadingVisual={XIcon}
              onClick={handleReset}
              size="small"
              variant="default"
            >
              {messages.archive.reset}
            </Button>
          )}
        </div>

        <div
          className={styles.graphFrame}
          data-calendar-mode={dataRevealed ? 'data' : 'doodle'}
          onMouseEnter={() => setDataRevealed(true)}
          onMouseLeave={() => setTooltip(null)}
          ref={graphFrameRef}
        >
          <div className={styles.graphScroller} ref={calendarScrollRef}>
            <div className={styles.graphCanvas}>
              <div aria-hidden="true" className={styles.monthRow}>
                {monthLabels.map(m => (
                  <span
                    className={styles.monthLabel}
                    key={`${m.colIndex}-${m.label}`}
                    style={{gridColumnStart: m.colIndex + 1}}
                  >
                    {m.label}
                  </span>
                ))}
              </div>

              <div className={styles.gridRow}>
                <div aria-hidden="true" className={styles.weekdayColumn}>
                  <span className={styles.weekdayLabel} style={{gridRowStart: 2}}>
                    {monLabel}
                  </span>
                  <span className={styles.weekdayLabel} style={{gridRowStart: 4}}>
                    {wedLabel}
                  </span>
                  <span className={styles.weekdayLabel} style={{gridRowStart: 6}}>
                    {friLabel}
                  </span>
                </div>

                <section
                  aria-label={messages.archive.calendarAriaLabel}
                  className={styles.weeksGrid}
                  style={{gridTemplateColumns: `repeat(${weeks.length}, 11px)`}}
                >
                  {weeks.map((week, wIdx) => (
                    <div className={styles.weekColumn} key={wIdx}>
                      {week.map((cell, rIdx) => {
                        if (!cell.date) {
                          return <span aria-hidden="true" className={styles.emptyCell} key={`pad-${wIdx}-${rIdx}`} />
                        }
                        const isSelected = selectedDate === cell.date
                        const date = formatLocalizedHumanDate(cell.date, lang)
                        const cellLabel = withTranslations(
                          cell.translations && !cell.count ? date : messages.archive.cellPostsOn(cell.count, date),
                          cell.translations,
                        )

                        return (
                          <button
                            aria-label={cellLabel}
                            aria-pressed={isSelected}
                            className={`${styles.dayCell} ${isSelected ? styles.dayCellSelected : ''}`}
                            data-calendar-count={cell.count}
                            data-calendar-translations={cell.translations || undefined}
                            data-calendar-date={cell.date}
                            data-doodle={!dataRevealed && cell.doodleLevel > 0 ? cell.doodleLevel : undefined}
                            data-level={dataRevealed ? cell.level : 0}
                            key={cell.date}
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

              <div aria-hidden="true" className={styles.legendRow}>
                <span>0</span>
                <span className={styles.legendSwatch} data-level="0" />
                <span className={styles.legendSwatch} data-level="1" />
                <span className={styles.legendSwatch} data-level="2" />
                <span className={styles.legendSwatch} data-level="3" />
                <span className={styles.legendSwatch} data-level="4" />
                <span>4+</span>
              </div>
            </div>
          </div>

          {tooltip && (
            <span
              className={`${styles.tooltip} ${tooltipAlignClass}`}
              data-calendar-tooltip="true"
              role="tooltip"
              style={{left: tooltip.left, top: tooltip.top}}
            >
              {tooltip.label}
            </span>
          )}
        </div>
      </section>

      {/* Archive Section */}
      <section aria-labelledby="archive-heading" className={styles.archiveSection}>
        <div className={styles.archiveHeaderRow}>
          <h2 className={styles.archiveHeading} id="archive-heading">
            {messages.archive.heading}
          </h2>
          {isFiltered && (
            <button className={styles.resetLinkButton} onClick={handleReset} type="button">
              {messages.archive.showAllPosts}
            </button>
          )}
        </div>

        <p aria-live="polite" className="sr-only" data-archive-status="true">
          {liveAnnouncement}
        </p>

        <div className={styles.timelineColumn} data-archive-timeline="true">
          {articles.length === 0 ? (
            <div className={styles.emptyState} data-archive-empty="true">
              {messages.archive.emptyPosts}
            </div>
          ) : (
            <>
              {selectedDate && !selectedDayHasActivity && (
                <div className={styles.emptyNotice} data-archive-day-empty="true">
                  <span>{messages.archive.noPostsOn(formatLocalizedHumanDate(selectedDate, lang))}</span>
                  <button className={styles.inlineResetBtn} onClick={handleReset} type="button">
                    {messages.archive.resetFilter}
                  </button>
                </div>
              )}

              {timelineGroups.length === 0 ? (
                <div className={styles.emptyState} data-archive-empty="true">
                  <p className={styles.emptyStateText}>
                    {selectedYear !== null
                      ? messages.archive.noPostsInYear(selectedYear)
                      : messages.archive.noPostsInPeriod}
                  </p>
                  {isFiltered && (
                    <button className={styles.resetButton} onClick={handleReset} type="button">
                      {messages.archive.resetFilter}
                    </button>
                  )}
                </div>
              ) : (
                <div className={styles.groupsList}>
                  {timelineGroups.map(group => (
                    <section className={styles.timelineGroup} key={group.key}>
                      <h3 className={styles.groupHeading}>
                        <span className={styles.groupHeadingInner}>
                          <span>{group.headingMain}</span>
                          {group.headingMuted && (
                            <span className={styles.groupHeadingMuted}> {group.headingMuted}</span>
                          )}
                        </span>
                      </h3>

                      <Timeline className={styles.timeline} clipSidebar>
                        {group.items.map(post => (
                          <Timeline.Item
                            data-archive-post={post.translationLabel ? undefined : post.stem}
                            data-archive-translation={post.translationLabel ? post.stem : undefined}
                            key={post.encodedPath}
                          >
                            <Timeline.Badge>
                              {post.translationLabel ? <GlobeIcon size={16} /> : <FlameIcon size={16} />}
                            </Timeline.Badge>
                            <Timeline.Body className={styles.timelineBody}>
                              <div className={styles.timelineEventRow}>
                                <span className={styles.eventLabel}>
                                  {post.translationLabel ? (
                                    <>
                                      {messages.archive.addedTranslation} ·{' '}
                                      <bdi lang={post.lang ?? siteLang}>{post.translationLabel}</bdi>
                                    </>
                                  ) : (
                                    messages.archive.publishedAPost
                                  )}
                                </span>
                                <time className={styles.eventDate} dateTime={post.publishedAt}>
                                  {formatLocalizedShortMonthDay(post.publishedLocalDate, lang)}
                                </time>
                              </div>

                              {post.translationLabel ? (
                                <NextPrimerLink
                                  className={styles.translationTitle}
                                  lang={post.lang ?? siteLang}
                                  hrefLang={post.lang ?? siteLang}
                                  href={articleRoute(post.stem, post.section)}
                                >
                                  {post.title}
                                </NextPrimerLink>
                              ) : (
                                <div className={styles.postCard}>
                                  <span aria-hidden="true" className={styles.postFileIcon}>
                                    <FileIcon size={16} />
                                  </span>
                                  <div className={styles.postCardContent} lang={post.lang ?? siteLang}>
                                    <NextPrimerLink
                                      className={styles.postCardLink}
                                      href={articleRoute(post.stem, post.section)}
                                    >
                                      {post.title}
                                    </NextPrimerLink>
                                    <p className={styles.postCardDesc}>{post.description}</p>
                                  </div>
                                </div>
                              )}
                            </Timeline.Body>
                          </Timeline.Item>
                        ))}
                      </Timeline>
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Desktop 165px Year Filter Rail */}
        <nav aria-label={messages.archive.yearFilterAriaLabel} className={styles.yearRail}>
          <ul className={styles.yearList}>
            {availableYears.map(year => {
              const active = selectedYear === year
              return (
                <li key={year}>
                  <button
                    aria-pressed={active}
                    className={`${styles.yearButton} ${active ? styles.yearButtonActive : ''}`}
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
