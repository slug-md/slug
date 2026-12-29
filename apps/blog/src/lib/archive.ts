import type {ArticleSummary} from '../build/types'
import {formatLocalizedHumanDate, formatLocalizedMonthYear, type SiteMessages} from './i18n'
export type TimelineEntry = Pick<
  ArticleSummary,
  'lang' | 'stem' | 'section' | 'encodedPath' | 'title' | 'publishedAt' | 'publishedLocalDate'
> & {description?: string; translationLabel?: string}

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

export function getTodayInTimezone(timeZone: string): string {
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

export interface CalendarCell {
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

export function activity(articles: TimelineEntry[]) {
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
}
export function rollingStart(todayLocalDate: string) {
  const todayUtc = toUtcDate(todayLocalDate)
  const dayOfWeek = todayUtc.getUTCDay() // 0 = Sun
  return addDays(todayLocalDate, -(52 * 7 + dayOfWeek))
}
export function calendar(
  rangeStart: string,
  rangeEnd: string,
  countsByDate: ReturnType<typeof activity>['countsByDate'],
  monthShort: string[],
) {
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
}
export function years(articles: Pick<TimelineEntry, 'publishedLocalDate'>[], todayLocalDate: string) {
  const todayYear = parseDateParts(todayLocalDate).year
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
}
export function groupTimeline(
  articles: TimelineEntry[],
  selectedYear: number | null,
  selectedDate: string | null,
  rollingStartDate: string,
  lang: string,
  messages: SiteMessages,
) {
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
}
