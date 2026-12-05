import 'server-only'
import { prisma } from '@/lib/prisma'
import type { StationConfig } from './stations'
import { stationDate } from './time'

// Usage is recorded in our own events table only (no PostHog on the portal): each
// proxied PostHog event would be one more billed Netlify request.

/** Events the shortlist page may send. Anything else in a batch is dropped. */
export const CLIENT_EVENTS = new Set([
  'page_view',
  'section_view',
  'carrier_open',
  'filter_change',
  'sort_change',
  'note_added',
  'note_edited',
  'note_deleted',
  'status_changed',
  'export_csv',
  'text_size_change',
  'theme_change',
])

/** Recorded by the server itself. */
export type ServerEvent = 'login' | 'logout' | 'terms_accepted' | 'invite_completed'

const MAX_PROPS_CHARS = 1000

function cleanProps(props: unknown): Record<string, unknown> {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(props as Record<string, unknown>).slice(0, 12)) {
    if (!/^[a-zA-Z_]{1,32}$/.test(k)) continue
    if (typeof v === 'string') out[k] = v.slice(0, 200)
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    else if (typeof v === 'boolean') out[k] = v
  }
  return JSON.stringify(out).length > MAX_PROPS_CHARS ? {} : out
}

export async function recordEvent(
  user: { id: string; orgId: string },
  event: ServerEvent,
  props: Record<string, unknown> = {},
): Promise<void> {
  await prisma.stationEvent.create({ data: { userId: user.id, orgId: user.orgId, event, props: cleanProps(props) as object } })
}

export type Batch = { events?: unknown; activeSeconds?: unknown }

/** At most one batch every ~5 minutes per tab, so cap what a single batch can claim. */
const MAX_ACTIVE_PER_BATCH = 15 * 60
const MAX_EVENTS_PER_BATCH = 200

export async function recordBatch(s: StationConfig, user: { id: string; orgId: string }, batch: Batch): Promise<number> {
  const list = Array.isArray(batch.events) ? batch.events.slice(0, MAX_EVENTS_PER_BATCH) : []
  const now = Date.now()
  const rows = list
    .map((e) => e as { event?: unknown; props?: unknown; at?: unknown })
    .filter((e) => typeof e.event === 'string' && CLIENT_EVENTS.has(e.event))
    .map((e) => {
      // Trust the browser's timestamp only within the last day; otherwise use now.
      const t = typeof e.at === 'string' ? Date.parse(e.at) : NaN
      const at = Number.isFinite(t) && t <= now + 60000 && t > now - 86400000 ? new Date(t) : new Date(now)
      return { userId: user.id, orgId: user.orgId, event: e.event as string, props: cleanProps(e.props) as object, at }
    })

  const seconds = Math.max(0, Math.min(MAX_ACTIVE_PER_BATCH, Math.round(Number(batch.activeSeconds) || 0)))
  // Active time is counted per calendar day in the station's own time zone.
  const day = new Date(`${stationDate(s.timeZone)}T00:00:00Z`)

  await Promise.all([
    rows.length ? prisma.stationEvent.createMany({ data: rows }) : null,
    seconds > 0
      ? prisma.$executeRaw`
          INSERT INTO linehaulstation.daily_active (user_id, day, seconds)
          VALUES (${user.id}::uuid, ${day}::date, ${seconds})
          ON CONFLICT (user_id, day) DO UPDATE SET seconds = daily_active.seconds + EXCLUDED.seconds`
      : null,
  ])
  return rows.length
}
