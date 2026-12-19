import type { BuildDiagnostic } from './types'

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/
const FIXED_COLON_OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/
const FIXED_COMPACT_OFFSET_RE = /^([+-])(\d{2})(\d{2})$/
const FIXED_UTC_PREFIX_RE = /^UTC([+-])(\d{1,2})(?::(\d{2}))?$/i

export function parseFixedUtcOffset(raw: string): { normalized: string; minutes: number } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.toUpperCase() === 'Z' || trimmed.toUpperCase() === 'UTC') {
    return { normalized: 'UTC', minutes: 0 }
  }

  const match =
    FIXED_COLON_OFFSET_RE.exec(trimmed) ??
    FIXED_COMPACT_OFFSET_RE.exec(trimmed) ??
    FIXED_UTC_PREFIX_RE.exec(trimmed)
  if (!match) return null

  const sign = match[1] === '-' ? -1 : 1
  const hours = Number(match[2])
  const mins = match[3] !== undefined ? Number(match[3]) : 0
  if (hours > 23 || mins > 59) return null

  const totalMinutes = sign * (hours * 60 + mins)
  if (totalMinutes === 0) {
    return { normalized: 'UTC', minutes: 0 }
  }
  const hh = String(hours).padStart(2, '0')
  const mm = String(mins).padStart(2, '0')
  return {
    normalized: `${sign < 0 ? '-' : '+'}${hh}:${mm}`,
    minutes: totalMinutes,
  }
}

interface WallClockParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatterCache.set(timeZone, fmt)
  }
  return fmt
}

export function validateTimezone(timeZone: string): { ok: true; timeZone: string } | { ok: false; error: BuildDiagnostic } {
  const trimmed = timeZone.trim()
  if (!trimmed) {
    return {
      ok: false,
      error: {
        field: 'timezone',
        code: 'INVALID_TIMEZONE',
        message: 'Timezone must be a non-empty UTC offset (e.g. "+08:00") or IANA timezone (e.g. "America/New_York")',
      },
    }
  }

  const fixed = parseFixedUtcOffset(trimmed)
  if (fixed) {
    return { ok: true, timeZone: fixed.normalized }
  }
  if (/^(?:[+-]|UTC[+-])/i.test(trimmed)) {
    return {
      ok: false,
      error: {
        field: 'timezone',
        code: 'INVALID_TIMEZONE',
        message: `Invalid UTC offset "${trimmed}"`,
      },
    }
  }

  try {
    getPartsFormatter(trimmed).format(new Date(0))
    return { ok: true, timeZone: trimmed }
  } catch {
    return {
      ok: false,
      error: {
        field: 'timezone',
        code: 'INVALID_TIMEZONE',
        message: `Invalid timezone "${trimmed}"`,
      },
    }
  }
}

function getWallClockInZone(utcMs: number, timeZone: string): WallClockParts {
  const fixed = parseFixedUtcOffset(timeZone)
  if (fixed) {
    const shifted = new Date(utcMs + fixed.minutes * 60_000)
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: shifted.getUTCSeconds(),
    }
  }

  const parts = getPartsFormatter(timeZone).formatToParts(new Date(utcMs))
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  let second = 0
  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value)
        break
      case 'month':
        month = Number(part.value)
        break
      case 'day':
        day = Number(part.value)
        break
      case 'hour':
        hour = Number(part.value) % 24
        break
      case 'minute':
        minute = Number(part.value)
        break
      case 'second':
        second = Number(part.value)
        break
    }
  }
  return { year, month, day, hour, minute, second }
}

export function formatSiteLocalDate(utcIsoOrDate: string | Date, timeZone: string): string {
  const date = typeof utcIsoOrDate === 'string' ? new Date(utcIsoOrDate) : utcIsoOrDate
  const parts = getWallClockInZone(date.getTime(), timeZone)
  const y = String(parts.year).padStart(4, '0')
  const m = String(parts.month).padStart(2, '0')
  const d = String(parts.day).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const check = new Date(Date.UTC(year, month - 1, day))
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
}

function wallClockEquals(a: WallClockParts, b: WallClockParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  )
}

function wallClockToUtcMs(parts: WallClockParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

function resolveLocalWallClockToUtc(
  target: WallClockParts,
  ms: number,
  timeZone: string,
  file: string,
  field: string,
  raw: string,
): { ok: true; utcIso: string; localDate: string } | { ok: false; error: BuildDiagnostic } {
  const targetAsUtc = wallClockToUtcMs(target)
  const fixed = parseFixedUtcOffset(timeZone)
  if (fixed) {
    const utcDate = new Date(targetAsUtc + ms - fixed.minutes * 60_000)
    return {
      ok: true,
      utcIso: utcDate.toISOString(),
      localDate: formatSiteLocalDate(utcDate, fixed.normalized),
    }
  }

  // Probe offsets across a broad window around the target so we discover every distinct UTC instant
  // that maps to the target wall clock in `timeZone` (catching DST gaps and 30/60/120-min overlaps).
  const probeDeltasHours = [-24, -6, -3, -2, -1, 0, 1, 2, 3, 6, 24]
  const validCandidates = new Set<number>()

  for (const deltaHours of probeDeltasHours) {
    const sampleUtc = targetAsUtc + deltaHours * 3_600_000
    const sampleWall = getWallClockInZone(sampleUtc, timeZone)
    const offsetMs = wallClockToUtcMs(sampleWall) - sampleUtc
    const candidateUtc = targetAsUtc - offsetMs

    // Refine once in case sample crossed a DST transition boundary
    const check1 = getWallClockInZone(candidateUtc, timeZone)
    if (wallClockEquals(check1, target)) {
      validCandidates.add(candidateUtc)
    } else {
      const offsetMs2 = wallClockToUtcMs(check1) - candidateUtc
      const candidateUtc2 = targetAsUtc - offsetMs2
      const check2 = getWallClockInZone(candidateUtc2, timeZone)
      if (wallClockEquals(check2, target)) {
        validCandidates.add(candidateUtc2)
      }
    }
  }

  if (validCandidates.size === 0) {
    return {
      ok: false,
      error: {
        file,
        field,
        code: 'DST_GAP',
        message: `Local time "${raw}" does not exist in timezone "${timeZone}" (DST gap); provide an explicit UTC offset`,
      },
    }
  }

  if (validCandidates.size > 1) {
    return {
      ok: false,
      error: {
        file,
        field,
        code: 'DST_AMBIGUOUS',
        message: `Local time "${raw}" is ambiguous in timezone "${timeZone}" (DST overlap); provide an explicit UTC offset`,
      },
    }
  }

  const [resolvedSecMs] = validCandidates
  const utcDate = new Date(resolvedSecMs! + ms)
  const utcIso = utcDate.toISOString()
  return {
    ok: true,
    utcIso,
    localDate: formatSiteLocalDate(utcDate, timeZone),
  }
}

export function resolveIsoTimestamp(
  raw: string,
  timeZone: string,
  file: string,
  field: string,
): { ok: true; utcIso: string; localDate: string } | { ok: false; error: BuildDiagnostic } {
  const trimmed = raw.trim()

  const dateOnlyMatch = DATE_ONLY_RE.exec(trimmed)
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1])
    const month = Number(dateOnlyMatch[2])
    const day = Number(dateOnlyMatch[3])
    if (!isValidCalendarDate(year, month, day)) {
      return {
        ok: false,
        error: {
          file,
          field,
          code: 'INVALID_DATE',
          message: `Invalid calendar date "${raw}"`,
        },
      }
    }
    return resolveLocalWallClockToUtc(
      { year, month, day, hour: 0, minute: 0, second: 0 },
      0,
      timeZone,
      file,
      field,
      raw,
    )
  }

  const dtMatch = DATETIME_RE.exec(trimmed)
  if (!dtMatch) {
    return {
      ok: false,
      error: {
        file,
        field,
        code: 'INVALID_DATE',
        message: `Invalid ISO date/timestamp "${raw}"`,
      },
    }
  }

  const year = Number(dtMatch[1])
  const month = Number(dtMatch[2])
  const day = Number(dtMatch[3])
  const hour = Number(dtMatch[4])
  const minute = Number(dtMatch[5])
  const second = dtMatch[6] !== undefined ? Number(dtMatch[6]) : 0
  const ms = dtMatch[7] !== undefined ? Number(dtMatch[7].padEnd(3, '0')) : 0
  const offset = dtMatch[8]

  if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
    return {
      ok: false,
      error: {
        file,
        field,
        code: 'INVALID_DATE',
        message: `Invalid calendar date or time component in "${raw}"`,
      },
    }
  }

  if (offset) {
    let offsetMinutes = 0
    if (offset !== 'Z') {
      const sign = offset[0] === '-' ? -1 : 1
      const oh = Number(offset.slice(1, 3))
      const om = Number(offset.slice(4, 6))
      if (oh > 23 || om > 59) {
        return {
          ok: false,
          error: {
            file,
            field,
            code: 'INVALID_DATE',
            message: `Invalid UTC offset "${offset}" in "${raw}"`,
          },
        }
      }
      offsetMinutes = sign * (oh * 60 + om)
    }

    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms) - offsetMinutes * 60_000
    const utcDate = new Date(utcMs)
    return {
      ok: true,
      utcIso: utcDate.toISOString(),
      localDate: formatSiteLocalDate(utcDate, timeZone),
    }
  }

  return resolveLocalWallClockToUtc({ year, month, day, hour, minute, second }, ms, timeZone, file, field, raw)
}
