import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { STAFF_EMAIL_DOMAIN } from './config'
import { carriers } from './dataset'
import { isCurrent } from './legal'
import { isStationKey, type StationConfig, type StationKey } from './stations'

// Usage analytics for /admin/analytics/linehaulstation, read straight from the
// portals' own tables (events, daily_active). Nothing here is tracked anew.
// Every query is for one station: its people (through their organization) and
// its own calendar days.
//
// Every query shares two fragments, so the cards, the tables and the chart always
// describe the same people over the same days:
//   * scope: which people (all clients, one org, Lanework, everyone, one person)
//   * window: the last N calendar days in the station's time zone, today included
//
// "Lanework" is anyone with an @lanework.ai address, whichever org they are in.

export type Scope =
  | { kind: 'clients' }
  | { kind: 'lanework' }
  | { kind: 'all' }
  | { kind: 'org'; orgId: string }
  | { kind: 'user'; userId: string }

export const LANEWORK_GROUP = 'Lanework'
const STAFF_PATTERN = `%@${STAFF_EMAIL_DOMAIN}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v)
}

export function isStaffEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`)
}

/** Scoped people (alias `su`) and the window start (`w.d0` date, `w.t0` timestamptz). */
function base(st: StationConfig, scope: Scope, days: number): Prisma.Sql {
  const staff = Prisma.sql`(u.email LIKE ${STAFF_PATTERN})`
  const where =
    scope.kind === 'clients'
      ? Prisma.sql`NOT ${staff}`
      : scope.kind === 'lanework'
        ? staff
        : scope.kind === 'org'
          ? Prisma.sql`u.org_id = ${scope.orgId}::uuid AND NOT ${staff}`
          : scope.kind === 'user'
            ? Prisma.sql`u.id = ${scope.userId}::uuid`
            : Prisma.sql`TRUE`
  const span = Math.max(1, Math.min(366, Math.floor(days)))
  return Prisma.sql`
    su AS (
      SELECT u.id, u.name, u.email, u.active, u.org_id, o.name AS org_name, ${staff} AS staff
      FROM linehaulstation.users u
      JOIN linehaulstation.orgs o ON o.id = u.org_id AND o.station = ${st.key}
      WHERE ${where}
    ),
    w AS (
      SELECT d0, (d0::timestamp AT TIME ZONE ${st.timeZone}) AS t0
      FROM (SELECT ((now() AT TIME ZONE ${st.timeZone})::date - ${span - 1}::int) AS d0) x
    ),
    ev AS (
      SELECT e.user_id, e.event, e.props, e.at
      FROM linehaulstation.events e
      JOIN su ON su.id = e.user_id
      CROSS JOIN w
      WHERE e.at >= w.t0
    ),
    da AS (
      SELECT d.user_id, d.day, d.seconds
      FROM linehaulstation.daily_active d
      JOIN su ON su.id = d.user_id
      CROSS JOIN w
      WHERE d.day >= w.d0 AND d.seconds > 0
    )`
}

const n = (v: unknown) => Number(v ?? 0)

// ---------------------------------------------------------------- people

export type PersonUsage = {
  id: string
  name: string
  email: string
  active: boolean
  orgId: string
  orgName: string
  staff: boolean
  /** "Lanework" for staff, otherwise the org's name. */
  group: string
  /** "lanework" for staff, otherwise the org id. Used as the scope link. */
  groupKey: string
  lastSeen: Date | null
  visits: number
  signIns: number
  activeSeconds: number
  carriersOpened: number
  notes: number
  statusChanges: number
  exports: number
  actions: number
  /** Did anything (an event or visible-tab time) in the window. */
  wasActive: boolean
}

/** One row per person in scope, active or not, with their numbers for the window. */
export async function peopleUsage(st: StationConfig, scope: Scope, days: number): Promise<PersonUsage[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH ${base(st, scope, days)}
    SELECT su.id, su.name, su.email, su.active, su.org_id, su.org_name, su.staff,
           (SELECT max(e.at) FROM linehaulstation.events e WHERE e.user_id = su.id) AS last_seen,
           coalesce(x.visits, 0) AS visits, coalesce(x.sign_ins, 0) AS sign_ins,
           coalesce(x.carriers, 0) AS carriers, coalesce(x.notes, 0) AS notes,
           coalesce(x.statuses, 0) AS statuses, coalesce(x.exports, 0) AS exports,
           coalesce(x.actions, 0) AS actions, coalesce(y.seconds, 0) AS seconds
    FROM su
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE event = 'page_view') AS visits,
             count(*) FILTER (WHERE event = 'login') AS sign_ins,
             count(*) FILTER (WHERE event = 'carrier_open') AS carriers,
             count(*) FILTER (WHERE event IN ('note_added', 'note_edited')) AS notes,
             count(*) FILTER (WHERE event = 'status_changed') AS statuses,
             count(*) FILTER (WHERE event = 'export_csv') AS exports,
             count(*) AS actions
      FROM ev WHERE ev.user_id = su.id
    ) x ON true
    LEFT JOIN LATERAL (SELECT sum(seconds) AS seconds FROM da WHERE da.user_id = su.id) y ON true
    ORDER BY (coalesce(x.actions, 0) + coalesce(y.seconds, 0)) > 0 DESC, last_seen DESC NULLS LAST, su.name`
  return rows.map((r) => {
    const staff = Boolean(r.staff)
    const activeSeconds = n(r.seconds)
    const actions = n(r.actions)
    return {
      id: String(r.id),
      name: String(r.name),
      email: String(r.email),
      active: Boolean(r.active),
      orgId: String(r.org_id),
      orgName: String(r.org_name),
      staff,
      group: staff ? LANEWORK_GROUP : String(r.org_name),
      groupKey: staff ? 'lanework' : String(r.org_id),
      lastSeen: (r.last_seen as Date | null) ?? null,
      visits: n(r.visits),
      signIns: n(r.sign_ins),
      activeSeconds,
      carriersOpened: n(r.carriers),
      notes: n(r.notes),
      statusChanges: n(r.statuses),
      exports: n(r.exports),
      actions,
      wasActive: actions > 0 || activeSeconds > 0,
    }
  })
}

// ---------------------------------------------------------------- totals and groups

export type UsageTotals = {
  people: number
  activePeople: number
  visits: number
  signIns: number
  activeSeconds: number
  carriersOpened: number
  notes: number
  statusChanges: number
  exports: number
  actions: number
}

/** Totals are the sum of the people rows, so the cards and the tables always agree. */
export function totalsOf(people: PersonUsage[]): UsageTotals {
  const t: UsageTotals = {
    people: people.length,
    activePeople: 0,
    visits: 0,
    signIns: 0,
    activeSeconds: 0,
    carriersOpened: 0,
    notes: 0,
    statusChanges: 0,
    exports: 0,
    actions: 0,
  }
  for (const p of people) {
    if (p.wasActive) t.activePeople++
    t.visits += p.visits
    t.signIns += p.signIns
    t.activeSeconds += p.activeSeconds
    t.carriersOpened += p.carriersOpened
    t.notes += p.notes
    t.statusChanges += p.statusChanges
    t.exports += p.exports
    t.actions += p.actions
  }
  return t
}

export type GroupUsage = UsageTotals & { key: string; name: string; lastSeen: Date | null }

/** One row per analytics group (Lanework, or a client org), busiest first. */
export function groupsOf(people: PersonUsage[]): GroupUsage[] {
  const by = new Map<string, { name: string; people: PersonUsage[] }>()
  for (const p of people) {
    const g = by.get(p.groupKey) ?? { name: p.group, people: [] }
    g.people.push(p)
    by.set(p.groupKey, g)
  }
  return [...by.entries()]
    .map(([key, g]) => {
      const lastSeen = g.people.reduce<Date | null>(
        (m, p) => (p.lastSeen && (!m || p.lastSeen > m) ? p.lastSeen : m),
        null,
      )
      return { key, name: g.name, lastSeen, ...totalsOf(g.people) }
    })
    .sort((a, b) => b.activeSeconds - a.activeSeconds || b.actions - a.actions || a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------- over time

export type DayPoint = { day: string; actions: number; people: number; seconds: number }

/** Every Chicago day in the window, including days with no activity. */
export async function usageTimeseries(st: StationConfig, scope: Scope, days: number): Promise<DayPoint[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH ${base(st, scope, days)},
    days AS (
      SELECT generate_series(w.d0::timestamp, (now() AT TIME ZONE ${st.timeZone})::date::timestamp, interval '1 day')::date AS day FROM w
    ),
    evd AS (
      SELECT (at AT TIME ZONE ${st.timeZone})::date AS day, user_id FROM ev
    )
    SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
           (SELECT count(*) FROM evd WHERE evd.day = days.day) AS actions,
           (SELECT count(DISTINCT uid) FROM (
              SELECT user_id AS uid FROM evd WHERE evd.day = days.day
              UNION SELECT user_id FROM da WHERE da.day = days.day
           ) p) AS people,
           (SELECT coalesce(sum(seconds), 0) FROM da WHERE da.day = days.day) AS seconds
    FROM days ORDER BY days.day`
  return rows.map((r) => ({ day: String(r.day), actions: n(r.actions), people: n(r.people), seconds: n(r.seconds) }))
}

// ---------------------------------------------------------------- what people do

export type Count = { label: string; value: number }

const FILTER_LABELS: Record<string, string> = {
  fSize: 'Fleet size',
  fStatus: 'Status',
  fNotes: 'Notes',
  fArch: 'Archetype',
}
const STATUS_LABELS: Record<string, string> = {
  none: 'Not reviewed',
  'to-contact': 'To contact',
  contacted: 'Contacted',
  'not-fit': 'Not a fit',
}
const NOTES_LABELS: Record<string, string> = {
  research: 'Has a research note',
  reviewer: 'Has reviewer notes',
  none: 'No notes',
}
const SORT_LABELS: Record<string, string> = {
  s: 'Score',
  n: 'Carrier name',
  mi: 'Distance',
  tr: 'Trucks',
  a: 'Archetype',
  st: 'Status',
  nt: 'Notes',
}
const SECTION_LABELS: Record<string, string> = {
  overview: 'Overview',
  method: 'Method',
  archetypes: 'Archetypes',
  review: 'Carrier list',
  definitions: 'Definitions',
}
export const EVENT_LABELS: Record<string, string> = {
  login: 'Signed in',
  logout: 'Signed out',
  invite_completed: 'Set a password',
  terms_accepted: 'Accepted the terms',
  page_view: 'Opened the shortlist',
  section_view: 'Viewed a section',
  carrier_open: 'Opened a carrier',
  filter_change: 'Filtered',
  sort_change: 'Sorted',
  note_added: 'Added a note',
  note_edited: 'Edited a note',
  note_deleted: 'Deleted a note',
  status_changed: 'Changed a status',
  export_csv: 'Exported CSV',
  text_size_change: 'Changed text size',
  theme_change: 'Changed theme',
}

export function filterLabel(st: StationConfig, filter: string, value: string): string {
  const name = FILTER_LABELS[filter] ?? filter
  const v =
    filter === 'fStatus'
      ? STATUS_LABELS[value]
      : filter === 'fNotes'
        ? NOTES_LABELS[value]
        : filter === 'fArch'
          ? st.archLabels[value]
          : undefined
  return `${name}: ${value === 'All' ? 'All' : (v ?? value)}`
}
export const statusLabel = (s: string) => STATUS_LABELS[s] ?? s
export const sortLabel = (k: string, dir?: unknown) =>
  `${SORT_LABELS[k] ?? k}${Number(dir) < 0 ? ', descending' : Number(dir) > 0 ? ', ascending' : ''}`
export const sectionLabel = (s: string) => SECTION_LABELS[s] ?? s

/** Count events in scope and window, grouped by a fixed expression over `props`. */
async function countBy(st: StationConfig, scope: Scope, days: number, event: string, key: Prisma.Sql, extra: Prisma.Sql, limit: number) {
  const rows = await prisma.$queryRaw<{ k1: string | null; k2: string | null; c: bigint }[]>`
    WITH ${base(st, scope, days)}
    SELECT ${key}, count(*) AS c
    FROM ev WHERE ev.event = ${event} ${extra}
    GROUP BY 1, 2 ORDER BY c DESC, 1 LIMIT ${limit}`
  return rows.map((r) => ({ k1: r.k1 ?? '', k2: r.k2 ?? '', c: Number(r.c) }))
}

/** Dot -> carrier name, from the stored dataset (never from what the browser sent). */
export async function carrierNames(st: StationConfig): Promise<Map<string, string>> {
  const list = await carriers(st.key)
  return new Map(list.map((c) => [String(c.dot), String(c.n)]))
}

export function carrierLabel(names: Map<string, string>, dot: string, sentName?: string): string {
  const name = names.get(dot) || sentName || ''
  return name ? `${name} (DOT ${dot})` : `DOT ${dot}`
}

export async function topCarriers(st: StationConfig, scope: Scope, days: number, names: Map<string, string>, limit = 10): Promise<Count[]> {
  const rows = await countBy(
    st,
    scope,
    days,
    'carrier_open',
    Prisma.sql`props->>'dot' AS k1, NULL::text AS k2`,
    Prisma.sql`AND coalesce(props->>'dot', '') <> ''`,
    limit,
  )
  return rows.map((r) => ({ label: carrierLabel(names, r.k1), value: r.c }))
}

export async function topSections(st: StationConfig, scope: Scope, days: number): Promise<Count[]> {
  const rows = await countBy(st, scope, days, 'section_view', Prisma.sql`props->>'section' AS k1, NULL::text AS k2`, Prisma.empty, 10)
  return rows.map((r) => ({ label: sectionLabel(r.k1), value: r.c }))
}

export async function topFilters(st: StationConfig, scope: Scope, days: number): Promise<Count[]> {
  const rows = await countBy(
    st,
    scope,
    days,
    'filter_change',
    Prisma.sql`props->>'filter' AS k1, props->>'value' AS k2`,
    Prisma.sql`AND props->>'filter' IS DISTINCT FROM 'search'`,
    12,
  )
  return rows.map((r) => ({ label: filterLabel(st, r.k1, r.k2), value: r.c }))
}

export async function topSearches(st: StationConfig, scope: Scope, days: number): Promise<Count[]> {
  const rows = await countBy(
    st,
    scope,
    days,
    'filter_change',
    Prisma.sql`lower(trim(props->>'value')) AS k1, NULL::text AS k2`,
    Prisma.sql`AND props->>'filter' = 'search' AND trim(coalesce(props->>'value', '')) <> ''`,
    10,
  )
  return rows.map((r) => ({ label: `“${r.k1}”`, value: r.c }))
}

export async function topSorts(st: StationConfig, scope: Scope, days: number): Promise<Count[]> {
  const rows = await countBy(st, scope, days, 'sort_change', Prisma.sql`props->>'key' AS k1, props->>'dir' AS k2`, Prisma.empty, 10)
  return rows.map((r) => ({ label: sortLabel(r.k1, r.k2), value: r.c }))
}

export async function topStatuses(st: StationConfig, scope: Scope, days: number): Promise<Count[]> {
  const rows = await countBy(st, scope, days, 'status_changed', Prisma.sql`props->>'status' AS k1, NULL::text AS k2`, Prisma.empty, 10)
  return rows.map((r) => ({ label: statusLabel(r.k1), value: r.c }))
}

// ---------------------------------------------------------------- recent activity

export type RecentEvent = {
  at: Date
  userId: string
  name: string
  group: string
  groupKey: string
  event: string
  detail: string
}

export function describe(st: StationConfig, event: string, props: Record<string, unknown>, names: Map<string, string>): string {
  const s = (k: string) => (typeof props[k] === 'string' ? (props[k] as string) : props[k] == null ? '' : String(props[k]))
  switch (event) {
    case 'carrier_open':
    case 'note_added':
    case 'note_edited':
    case 'note_deleted':
      return s('dot') ? carrierLabel(names, s('dot'), event === 'carrier_open' ? s('name') : undefined) : ''
    case 'status_changed':
      return s('dot') ? `${carrierLabel(names, s('dot'))} → ${statusLabel(s('status'))}` : statusLabel(s('status'))
    case 'filter_change':
      return s('filter') === 'search' ? `Search “${s('value')}”` : filterLabel(st, s('filter'), s('value'))
    case 'sort_change':
      return sortLabel(s('key'), props.dir)
    case 'section_view':
      return sectionLabel(s('section'))
    case 'export_csv':
      return props.rows != null ? `${s('rows')} rows` : ''
    case 'text_size_change':
      return s('size') ? `${s('size')}` : ''
    case 'theme_change':
      return s('theme')
    default:
      return ''
  }
}

export async function recentEvents(st: StationConfig, scope: Scope, days: number, names: Map<string, string>, limit = 50): Promise<RecentEvent[]> {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH ${base(st, scope, days)}
    SELECT ev.at, ev.event, ev.props, su.id AS user_id, su.name, su.org_id, su.org_name, su.staff
    FROM ev JOIN su ON su.id = ev.user_id
    ORDER BY ev.at DESC LIMIT ${Math.max(1, Math.min(500, limit))}`
  return rows.map((r) => {
    const staff = Boolean(r.staff)
    const event = String(r.event)
    return {
      at: r.at as Date,
      userId: String(r.user_id),
      name: String(r.name),
      group: staff ? LANEWORK_GROUP : String(r.org_name),
      groupKey: staff ? 'lanework' : String(r.org_id),
      event,
      detail: describe(st, event, (r.props as Record<string, unknown>) ?? {}, names),
    }
  })
}

// ---------------------------------------------------------------- one person

export type PersonInfo = {
  id: string
  name: string
  email: string
  active: boolean
  hasPassword: boolean
  orgId: string
  orgName: string
  station: StationKey
  staff: boolean
  group: string
  groupKey: string
  createdAt: Date
  lastSeen: Date | null
  termsCurrent: boolean
  acceptedAt: Date | null
}

export async function personInfo(userId: string): Promise<PersonInfo | null> {
  if (!isUuid(userId)) return null
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT u.id, u.name, u.email, u.active, (u.password_hash IS NOT NULL) AS has_password,
           u.created_at, o.id AS org_id, o.name AS org_name, o.station,
           (SELECT max(at) FROM linehaulstation.events e WHERE e.user_id = u.id) AS last_seen,
           t.terms_version, t.privacy_version, t.accepted_at
    FROM linehaulstation.users u
    JOIN linehaulstation.orgs o ON o.id = u.org_id
    LEFT JOIN LATERAL (
      SELECT terms_version, privacy_version, accepted_at FROM linehaulstation.terms_acceptances
      WHERE user_id = u.id AND station = o.station ORDER BY accepted_at DESC LIMIT 1
    ) t ON true
    WHERE u.id = ${userId}::uuid`
  const r = rows[0]
  if (!r) return null
  const email = String(r.email)
  const staff = isStaffEmail(email)
  const station: StationKey = isStationKey(r.station) ? r.station : 'linehaulstation'
  return {
    id: String(r.id),
    name: String(r.name),
    email,
    active: Boolean(r.active),
    hasPassword: Boolean(r.has_password),
    orgId: String(r.org_id),
    orgName: String(r.org_name),
    station,
    staff,
    group: staff ? LANEWORK_GROUP : String(r.org_name),
    groupKey: staff ? 'lanework' : String(r.org_id),
    createdAt: r.created_at as Date,
    lastSeen: (r.last_seen as Date | null) ?? null,
    termsCurrent: isCurrent(station, (r.terms_version as string | null) ?? null, (r.privacy_version as string | null) ?? null),
    acceptedAt: (r.accepted_at as Date | null) ?? null,
  }
}
