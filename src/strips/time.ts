/** When a photo was taken, and the test day that follows from it. */

import type { ExifTime } from './exif'

export interface TakenAt {
  /** Local time where the photo was taken, "YYYY-MM-DDTHH:MM:SS". */
  local: string
  /** UTC offset, when the photo records it. */
  offset: string | null
  /** From the photo's own EXIF data, or only the file's modified date (less reliable). */
  source: 'exif' | 'file'
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A timestamp as local "YYYY-MM-DDTHH:MM:SS" in this browser's time zone. */
export function localDateTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function takenAtFor(exif: ExifTime | null, lastModified: number): TakenAt {
  if (exif) return { local: exif.local, offset: exif.offset, source: 'exif' }
  return { local: localDateTime(lastModified), offset: null, source: 'file' }
}

/** A local date-time as seconds on a uniform clock (treated as UTC, so no daylight-saving jumps), for differences. */
export function localSeconds(local: string): number {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/)
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : NaN
}

/** "YYYY-MM-DD" of a local date-time. */
export function dayOf(local: string): string {
  return local.slice(0, 10)
}

export function isDay(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

function dateFromDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** "Tue, Dec 2, 2026", or "Tue, Dec 2" without the year. */
export function formatDay(day: string, withYear = true): string {
  if (!isDay(day)) return day
  return dateFromDay(day).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  })
}

/** "Dec 2", for tight spots. */
export function formatShortDay(day: string): string {
  if (!isDay(day)) return day
  return dateFromDay(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** "9:41 AM" from a local date-time. */
export function formatTime(local: string): string {
  const m = local.match(/T(\d{2}):(\d{2})/)
  if (!m) return ''
  const d = new Date(2000, 0, 1, Number(m[1]), Number(m[2]))
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
