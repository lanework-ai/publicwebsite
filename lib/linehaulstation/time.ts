// Calendar days in a station's own time zone (stations.ts): West Memphis counts
// days in Chicago time, Kingman in Arizona time (no daylight saving time).

const CHICAGO = 'America/Chicago'

/** The calendar date of `d` in `timeZone`, as YYYY-MM-DD. */
export function stationDate(timeZone: string, d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

/** The date before `day` (YYYY-MM-DD). */
export function previousDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * UTC bounds of a calendar day in `timeZone`. Noon is never in a DST gap, so
 * finding the offset at noon and at the next noon is exact for both edges.
 */
export function dayBounds(day: string, timeZone: string): { start: Date; end: Date } {
  const offsetAt = (iso: string) => {
    const d = new Date(iso)
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(d)
      .find((p) => p.type === 'timeZoneName')?.value // e.g. "GMT-6"
    const m = parts?.match(/GMT([+-]\d+)(?::(\d+))?/)
    const hours = m ? Number(m[1]) : 0
    const mins = m?.[2] ? Number(m[2]) * Math.sign(hours || 1) : 0
    return hours * 60 + mins
  }
  const startOffset = offsetAt(`${day}T12:00:00Z`)
  const next = new Date(`${day}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  const nextDay = next.toISOString().slice(0, 10)
  const endOffset = offsetAt(`${nextDay}T12:00:00Z`)
  const start = new Date(Date.parse(`${day}T00:00:00Z`) - startOffset * 60000)
  const end = new Date(Date.parse(`${nextDay}T00:00:00Z`) - endOffset * 60000)
  return { start, end }
}

export function formatInZone(d: Date | string | null | undefined, timeZone: string, withTime = true): string {
  if (!d) return ''
  const date = typeof d === 'string' ? new Date(d) : d
  if (isNaN(date.getTime())) return ''
  return date.toLocaleString('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  })
}

// Chicago (West Memphis) forms, kept for the shared daily digest claim and existing callers.
export const chicagoDate = (d: Date = new Date()) => stationDate(CHICAGO, d)
export const chicagoDayBounds = (day: string) => dayBounds(day, CHICAGO)
export const formatChicago = (d: Date | string | null | undefined, withTime = true) => formatInZone(d, CHICAGO, withTime)
