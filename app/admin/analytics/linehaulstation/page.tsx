import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import { normalizeRange, rangeToDays } from '@/lib/posthog-query'
import { AreaLineChart, BarList, DataTable, RangeToggle, StatGrid, WidgetError } from '@/components/Analytics/charts'
import { assertAdmin } from '@/lib/linehaulstation/admin'
import { STATION_LIST, STATIONS, stationFromParam } from '@/lib/linehaulstation/stations'
import { formatInZone } from '@/lib/linehaulstation/time'
import {
  EVENT_LABELS,
  LANEWORK_GROUP,
  carrierNames,
  groupsOf,
  isUuid,
  peopleUsage,
  personInfo,
  recentEvents,
  topCarriers,
  topFilters,
  topSearches,
  topSections,
  topSorts,
  topStatuses,
  totalsOf,
  usageTimeseries,
  type PersonInfo,
  type Scope,
} from '@/lib/linehaulstation/analytics'

export const metadata = {
  title: 'Linehaul Station usage · Lanework Admin',
  robots: { index: false, follow: false },
}

// Reads the portal's own tables on each view. Only admins open it, so there is
// nothing worth caching, and a stale number here would be misleading.
export const dynamic = 'force-dynamic'

const PATH = '/admin/analytics/linehaulstation'
const RANGE_LABELS: Record<string, string> = { '7d': 'last 7 days', '30d': 'last 30 days', '90d': 'last 90 days' }

const fmt = (v: number) => new Intl.NumberFormat('en-US').format(v)

function duration(seconds: number): string {
  const m = Math.round(seconds / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

const LINK: React.CSSProperties = { color: 'var(--lw-accent-soft)', textDecoration: 'none' }
const MUTED: React.CSSProperties = { color: 'var(--lw-dim)', fontSize: 14, margin: 0 }

function chip(href: string, label: string, active: boolean) {
  return (
    <Link
      key={href}
      href={href}
      aria-current={active ? 'page' : undefined}
      style={{
        fontSize: 14,
        padding: '8px 14px',
        borderRadius: 999,
        border: `1px solid ${active ? 'var(--lw-accent-soft)' : 'var(--lw-line-2)'}`,
        background: active ? 'var(--lw-panel-accent)' : 'transparent',
        color: active ? 'var(--lw-fg)' : 'var(--lw-fg-2)',
        textDecoration: 'none',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </Link>
  )
}

export default async function StationUsage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; scope?: string; user?: string; station?: string }>
}) {
  await assertAdmin()
  const params = await searchParams
  const range = normalizeRange(params.range)
  const days = rangeToDays(range)
  const rangeLabel = RANGE_LABELS[range] ?? 'last 30 days'

  // Resolve who this page is about. Anything unknown falls back to all clients.
  // A person's page is always shown for their own station.
  let person: PersonInfo | null = null
  let notice = ''
  if (params.user) {
    person = isUuid(params.user) ? await personInfo(params.user) : null
    if (!person) notice = 'That person was not found, so this shows all clients.'
  }
  const st = person ? STATIONS[person.station] : stationFromParam(params.station)
  const formatChicago = (d: Date | string | null | undefined, withTime = true) => formatInZone(d, st.timeZone, withTime)
  const stationQuery = st.key === 'linehaulstation' ? undefined : st.key

  const orgs = await prisma.stationOrg.findMany({ where: { station: st.key }, orderBy: { name: 'asc' }, select: { id: true, name: true } })
  const scopeParam = params.scope ?? 'clients'
  const org = isUuid(scopeParam) ? orgs.find((o) => o.id === scopeParam) : undefined
  const scope: Scope = person
    ? { kind: 'user', userId: person.id }
    : org
      ? { kind: 'org', orgId: org.id }
      : scopeParam === 'lanework'
        ? { kind: 'lanework' }
        : scopeParam === 'all'
          ? { kind: 'all' }
          : { kind: 'clients' }
  const scopeKey = scope.kind === 'org' ? scope.orgId : scope.kind === 'user' ? '' : scope.kind

  const scopeTitle =
    scope.kind === 'user'
      ? person!.name
      : scope.kind === 'org'
        ? org!.name
        : scope.kind === 'lanework'
          ? LANEWORK_GROUP
          : scope.kind === 'all'
            ? 'Everyone'
            : 'All clients'

  const href = (q: { scope?: string; user?: string; station?: string }) => {
    const s = new URLSearchParams()
    const station = q.station ?? stationQuery
    if (station && station !== 'linehaulstation' && !q.user) s.set('station', station)
    if (q.user) s.set('user', q.user)
    else if (q.scope && q.scope !== 'clients') s.set('scope', q.scope)
    if (range !== '30d') s.set('range', range)
    const qs = s.toString()
    return qs ? `${PATH}?${qs}` : PATH
  }
  const personLink = (id: string, name: string) => (
    <Link href={href({ user: id })} style={LINK}>
      {name}
    </Link>
  )
  const groupLink = (key: string, name: string) => (
    <Link href={href({ scope: key })} style={LINK}>
      {name}
    </Link>
  )

  const names = await carrierNames(st).catch(() => new Map<string, string>())

  const [people, series, carriers, sections, filters, searches, sorts, statuses, recent] = await Promise.allSettled([
    peopleUsage(st, scope, days),
    usageTimeseries(st, scope, days),
    topCarriers(st, scope, days, names),
    topSections(st, scope, days),
    topFilters(st, scope, days),
    topSearches(st, scope, days),
    topSorts(st, scope, days),
    topStatuses(st, scope, days),
    recentEvents(st, scope, days, names, scope.kind === 'user' ? 100 : 50),
  ])

  const reason = (r: PromiseSettledResult<unknown>) =>
    r.status === 'rejected' ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : ''
  const bars = (title: string, r: PromiseSettledResult<{ label: string; value: number }[]>) =>
    r.status === 'fulfilled' ? <BarList title={title} items={r.value} /> : <WidgetError title={title} message={reason(r)} />

  const totals = people.status === 'fulfilled' ? totalsOf(people.value) : null
  const groups = people.status === 'fulfilled' ? groupsOf(people.value) : []
  const showGroups = scope.kind === 'clients' || scope.kind === 'all'

  return (
    <div className="ll-root">
      <div className="ll-section" style={{ paddingTop: 40, paddingBottom: 64 }}>
        <header style={{ display: 'grid', gap: 20, marginBottom: 28 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16 }}>
            <div>
              <div className="ll-label" style={{ fontSize: 12, marginBottom: 8 }}>
                Lanework Admin · <Link href="/admin/analytics" style={LINK}>Analytics</Link> ·{' '}
                <Link href={stationQuery ? `/admin/linehaulstation?station=${stationQuery}` : '/admin/linehaulstation'} style={LINK}>
                  {st.name} admin
                </Link>
              </div>
              <h1 style={{ fontSize: 'var(--text-h2)', fontWeight: 500, letterSpacing: 'var(--tracking-tight)', margin: 0 }}>
                {st.name} usage
              </h1>
              <p style={{ ...MUTED, marginTop: 8 }}>
                {scopeTitle}, {rangeLabel} ({st.tzLabel} time)
              </p>
            </div>
            <RangeToggle
              active={range}
              basePath={PATH}
              query={person ? { user: person.id } : { station: stationQuery, scope: scopeKey === 'clients' ? undefined : scopeKey }}
            />
          </div>

          <nav aria-label="Station" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {STATION_LIST.map((x) => chip(href({ station: x.key, scope: 'clients' }), x.name, x.key === st.key))}
          </nav>

          <nav aria-label="Whose usage" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {chip(href({ scope: 'clients' }), 'All clients', scope.kind === 'clients')}
            {orgs.map((o) => chip(href({ scope: o.id }), o.name, scope.kind === 'org' && scope.orgId === o.id))}
            {chip(href({ scope: 'lanework' }), LANEWORK_GROUP, scope.kind === 'lanework')}
            {chip(href({ scope: 'all' }), 'Everyone', scope.kind === 'all')}
          </nav>

          {notice ? (
            <p role="status" style={{ ...MUTED, color: 'var(--lw-fg-2)' }}>
              {notice}
            </p>
          ) : null}

          {person ? (
            <div
              style={{
                border: '1px solid var(--lw-line-2)',
                borderRadius: 12,
                padding: 22,
                background: 'var(--lw-panel)',
                display: 'grid',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 14 }}>
                <Link href={href({ scope: person.groupKey })} style={LINK}>
                  ← {person.group}
                </Link>
              </div>
              <div style={{ fontSize: 20, color: 'var(--lw-fg)', fontWeight: 500 }}>{person.name}</div>
              <p style={MUTED}>
                {person.email} · {person.group}
                {person.staff ? ` (account sits in ${person.orgName})` : ''} ·{' '}
                {person.active ? (person.hasPassword ? 'Active' : 'Invited, no password yet') : 'Deactivated'}
              </p>
              <p style={MUTED}>
                Last seen {person.lastSeen ? formatChicago(person.lastSeen) : 'never'} · Added{' '}
                {formatChicago(person.createdAt, false)} ·{' '}
                {person.acceptedAt
                  ? person.termsCurrent
                    ? `Accepted the current terms ${formatChicago(person.acceptedAt, false)}`
                    : 'Has not accepted the current terms'
                  : 'Has not accepted the terms'}
              </p>
            </div>
          ) : null}
        </header>

        {/* minmax(0, 1fr): wide tables scroll inside their panel instead of widening the page */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
          {totals ? (
            <StatGrid
              // 4 per row on desktop, 2 on a phone
              min="max(150px, 22%)"
              cards={[
                ...(scope.kind === 'user'
                  ? []
                  : [{ label: 'Active people', value: fmt(totals.activePeople), note: `of ${fmt(totals.people)} with access` }]),
                { label: 'Visits', value: fmt(totals.visits), note: 'shortlist opened' },
                { label: 'Sign-ins', value: fmt(totals.signIns), note: 'with a password' },
                { label: 'Active time', value: duration(totals.activeSeconds), note: 'tab visible' },
                { label: 'Carriers opened', value: fmt(totals.carriersOpened) },
                { label: 'Notes', value: fmt(totals.notes), note: 'added or edited' },
                { label: 'Status changes', value: fmt(totals.statusChanges) },
                { label: 'CSV exports', value: fmt(totals.exports) },
              ]}
            />
          ) : (
            <WidgetError title="Totals" message={reason(people)} />
          )}

          {showGroups ? (
            people.status === 'fulfilled' ? (
              <DataTable
                title="By organization"
                empty="No organizations yet."
                columns={[
                  { key: 'name', label: 'Organization' },
                  { key: 'people', label: 'Active / people', numeric: true },
                  { key: 'visits', label: 'Visits', numeric: true },
                  { key: 'signIns', label: 'Sign-ins', numeric: true },
                  { key: 'time', label: 'Active time', numeric: true },
                  { key: 'carriers', label: 'Carriers', numeric: true },
                  { key: 'notes', label: 'Notes', numeric: true },
                  { key: 'statuses', label: 'Statuses', numeric: true },
                  { key: 'exports', label: 'Exports', numeric: true },
                  { key: 'last', label: 'Last seen' },
                ]}
                rows={groups.map((g) => ({
                  name: groupLink(g.key, g.name),
                  people: `${fmt(g.activePeople)} / ${fmt(g.people)}`,
                  visits: fmt(g.visits),
                  signIns: fmt(g.signIns),
                  time: duration(g.activeSeconds),
                  carriers: fmt(g.carriersOpened),
                  notes: fmt(g.notes),
                  statuses: fmt(g.statusChanges),
                  exports: fmt(g.exports),
                  last: g.lastSeen ? formatChicago(g.lastSeen) : 'never',
                }))}
              />
            ) : (
              <WidgetError title="By organization" message={reason(people)} />
            )
          ) : null}

          {scope.kind !== 'user' ? (
            people.status === 'fulfilled' ? (
              <DataTable
                title="People"
                empty="Nobody has access in this group yet."
                columns={[
                  { key: 'name', label: 'Person' },
                  { key: 'group', label: 'Organization' },
                  { key: 'last', label: 'Last seen' },
                  { key: 'visits', label: 'Visits', numeric: true },
                  { key: 'signIns', label: 'Sign-ins', numeric: true },
                  { key: 'time', label: 'Active time', numeric: true },
                  { key: 'carriers', label: 'Carriers', numeric: true },
                  { key: 'notes', label: 'Notes', numeric: true },
                  { key: 'statuses', label: 'Statuses', numeric: true },
                  { key: 'exports', label: 'Exports', numeric: true },
                ]}
                rows={people.value.map((p) => ({
                  name: (
                    <span>
                      {personLink(p.id, p.name)}
                      {p.active ? null : <span style={{ color: 'var(--lw-dim)' }}> (deactivated)</span>}
                    </span>
                  ),
                  group: p.group,
                  last: p.lastSeen ? formatChicago(p.lastSeen) : 'never',
                  visits: fmt(p.visits),
                  signIns: fmt(p.signIns),
                  time: duration(p.activeSeconds),
                  carriers: fmt(p.carriersOpened),
                  notes: fmt(p.notes),
                  statuses: fmt(p.statusChanges),
                  exports: fmt(p.exports),
                }))}
              />
            ) : (
              <WidgetError title="People" message={reason(people)} />
            )
          ) : null}

          {series.status === 'fulfilled' ? (
            <AreaLineChart
              title="Portal actions per day"
              empty="No activity in this window yet."
              data={
                series.value.some((d) => d.actions > 0)
                  ? series.value.map((d) => ({ day: d.day, views: d.actions, visitors: d.people }))
                  : []
              }
            />
          ) : (
            <WidgetError title="Portal actions per day" message={reason(series)} />
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 16 }}>
            {bars('Most-opened carriers', carriers)}
            {bars('Sections viewed', sections)}
            {bars('Filters used', filters)}
            {bars('Top searches', searches)}
            {bars('Sort used', sorts)}
            {bars('Status changes', statuses)}
          </div>

          {recent.status === 'fulfilled' ? (
            <DataTable
              title={scope.kind === 'user' ? 'Their latest actions' : 'Recent activity'}
              empty="No activity in this window yet."
              columns={[
                { key: 'at', label: `When (${st.tzLabel})` },
                ...(scope.kind === 'user'
                  ? []
                  : [
                      { key: 'who', label: 'Person' },
                      { key: 'group', label: 'Organization' },
                    ]),
                { key: 'event', label: 'Action' },
                { key: 'detail', label: 'Detail' },
              ]}
              rows={recent.value.map((e) => ({
                at: <span style={{ whiteSpace: 'nowrap' }}>{formatChicago(e.at)}</span>,
                who: personLink(e.userId, e.name),
                group: e.group,
                event: EVENT_LABELS[e.event] ?? e.event,
                detail: e.detail,
              }))}
            />
          ) : (
            <WidgetError title="Recent activity" message={reason(recent)} />
          )}

          <p style={{ ...MUTED, fontSize: 13, lineHeight: 1.6, maxWidth: '80ch' }}>
            From the portal&rsquo;s own usage log (no PostHog). Anyone with an @lanework.ai address counts as Lanework,
            whichever organization their account is in. Days run midnight to midnight, {st.tzLabel} time. Active time arrives in
            batches when a tab is hidden or closed, so the last few minutes may not show yet. Deactivating someone keeps
            their history; deleting them removes it.
          </p>
        </div>
      </div>
    </div>
  )
}
