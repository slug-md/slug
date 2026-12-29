'use client'

import {FileIcon, FlameIcon, GlobeIcon, XIcon} from '@primer/octicons-react'
import {Button, Timeline} from '@primer/react'
import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {articleRoute} from '../lib/href'
import {
  formatLocalizedHumanDate,
  formatLocalizedShortMonthDay,
  getLocalizedShortMonths,
  getLocalizedWeekdaysShort,
} from '../lib/i18n'
import {NextPrimerLink} from './NextPrimerLink'
import {useLanguage} from './LanguageProvider'
import styles from './OverviewArchive.module.css'
import {
  activity,
  calendar,
  years,
  rollingStart,
  groupTimeline,
  getTodayInTimezone,
  type TimelineEntry,
  type CalendarCell,
} from '../lib/archive'
export type {TimelineEntry} from '../lib/archive'

const noopSubscribe = () => () => {}

interface OverviewArchiveProps {
  articles: TimelineEntry[]
  timezone: string
  initialTodayLocalDate: string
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

  const {countsByDate, totalTranslations} = useMemo(() => activity(articles), [articles])
  const rollingStartDate = rollingStart(todayLocalDate)
  const rangeStart = selectedYear !== null ? `${selectedYear}-01-01` : rollingStartDate
  const rangeEnd = selectedYear !== null ? `${selectedYear}-12-31` : todayLocalDate

  const {weeks, monthLabels, periodTotalCount, periodTranslations} = useMemo(
    () => calendar(rangeStart, rangeEnd, countsByDate, monthShort),
    [rangeStart, rangeEnd, countsByDate, monthShort],
  )
  const availableYears = useMemo(() => years(articles, todayLocalDate), [articles, todayLocalDate])
  const {timelineGroups, selectedDayHasActivity} = useMemo(
    () => groupTimeline(articles, selectedYear, selectedDate, rollingStartDate, lang, messages),
    [articles, selectedYear, selectedDate, rollingStartDate, lang, messages],
  )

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
