import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { DataTable } from '@/components/Analytics/charts'
import { activity } from '@/lib/linehaulstation/admin'
import { datasetInfo } from '@/lib/linehaulstation/dataset'
import { legalDocs } from '@/lib/linehaulstation/legal'
import { STATION_LIST, stationFromParam, type StationConfig } from '@/lib/linehaulstation/stations'
import { formatInZone } from '@/lib/linehaulstation/time'
import { setUserActive } from './actions'
import { CreateOrgForm, InviteForm, ReinviteButton, UploadForm, ghost } from './forms'

export const metadata: Metadata = { title: 'Linehaul Station admin · Lanework', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

const PANEL: React.CSSProperties = { background: 'var(--lw-panel)', border: '1px solid var(--lw-line-2)', borderRadius: 10, padding: 20 }
const H2: React.CSSProperties = { fontSize: 16, fontWeight: 500, margin: '0 0 12px', color: 'var(--lw-fg)' }
const P: React.CSSProperties = { fontSize: 14, color: 'var(--lw-muted)', margin: '0 0 12px', maxWidth: '75ch' }
const CHIP: React.CSSProperties = { display: 'inline-block', padding: '6px 12px', borderRadius: 999, border: '1px solid var(--lw-line-3)', fontSize: 14, textDecoration: 'none', color: 'var(--lw-fg-2)' }
const CHIP_ON: React.CSSProperties = { ...CHIP, borderColor: 'var(--lw-fg)', color: 'var(--lw-fg)', background: 'var(--lw-panel-2)' }

/** Admin links keep today's addresses for West Memphis, the original station. */
const withStation = (path: string, s: StationConfig) => (s.key === 'linehaulstation' ? path : `${path}${path.includes('?') ? '&' : '?'}station=${s.key}`)

function StationChips({ current }: { current: StationConfig }) {
  return (
    <nav aria-label="Station" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 14px' }}>
      {STATION_LIST.map((s) => (
        <a key={s.key} href={withStation('/admin/linehaulstation', s)} style={s.key === current.key ? CHIP_ON : CHIP} aria-current={s.key === current.key ? 'page' : undefined}>
          {s.name}
        </a>
      ))}
    </nav>
  )
}

/**
 * Station portal admin, behind the /admin Basic Auth (middleware.ts). Every
 * action re-checks it (lib/linehaulstation/admin.ts assertAdmin). ?station= picks
 * the station; without it the page shows West Memphis, as it always has.
 */
export default async function StationAdmin({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams
  const s = stationFromParam(q.station)
  const { TERMS, PRIVACY } = legalDocs(s.key)
  const when = (d: Date | string | null | undefined, withTime = true) => formatInZone(d, s.timeZone, withTime)
  const deleted = typeof q.deleted === 'string' ? q.deleted.slice(0, 120) : ''
  const [info, orgs, people] = await Promise.all([
    datasetInfo(s.key),
    prisma.stationOrg.findMany({ where: { station: s.key }, orderBy: { name: 'asc' }, include: { _count: { select: { users: true } } } }),
    activity(s.key),
  ])

  return (
    <div className="ll-root">
      <div className="ll-section" style={{ paddingTop: 40, paddingBottom: 64 }}>
        <header style={{ marginBottom: 28 }}>
          <div className="ll-label" style={{ fontSize: 12, marginBottom: 8 }}>Lanework Admin</div>
          <StationChips current={s} />
          <h1 style={{ fontSize: 'var(--text-h2)', fontWeight: 500, letterSpacing: 'var(--tracking-tight)', margin: 0 }}>{s.name}</h1>
          <p style={{ ...P, marginTop: 10 }}>
            Client portal at <a href={`${s.base}/login`}>{s.base}</a>. Current documents: Terms of Use v{TERMS.version}, Privacy Notice v
            {PRIVACY.version}. Raise a version in{' '}
            <code>{s.key === 'linehaulstation' ? 'lib/linehaulstation/legal/' : `lib/linehaulstation/${s.key}/legal/`}</code> and everyone at this
            station accepts again on their next visit. Times are {s.tzLabel} time.
          </p>
          <p style={{ ...P, marginTop: 10 }}>
            <a href={withStation('/admin/analytics/linehaulstation', s)}>Usage analytics →</a> by organization and by person, over 7, 30 or 90 days.
          </p>
        </header>

        <div style={{ display: 'grid', gap: 16 }}>
          {deleted ? (
            <p role="status" style={{ ...PANEL, margin: 0, fontSize: 15 }}>
              Deleted {deleted}, its people, notes and activity.
            </p>
          ) : null}
          <section style={PANEL}>
            <h2 style={H2}>1. Carrier data</h2>
            <p style={P}>
              {info
                ? `${info.rowCount.toLocaleString('en-US')} carriers, uploaded ${when(info.uploadedAt)} (version ${info.version}).`
                : 'No carrier data yet. Upload carriers.json before creating an organization.'}{' '}
              The file is stored only in the database, never in the code. Replacing it never changes anyone’s notes.
            </p>
            <UploadForm station={s.key} currentRows={info?.rowCount ?? null} />
          </section>

          <section style={PANEL}>
            <h2 style={H2}>2. Organizations</h2>
            <p style={P}>
              Each new organization starts with Lanework’s research notes on the carriers that were web-checked, and the carriers that failed the web
              check marked Not a fit. Its notes and statuses are shared by everyone in it and invisible to other organizations.
            </p>
            {orgs.length ? (
              <ul style={{ margin: '0 0 14px', paddingLeft: 18, fontSize: 15 }}>
                {orgs.map((o) => (
                  <li key={o.id} style={{ marginBottom: 4 }}>
                    <a href={`/admin/linehaulstation/orgs/${o.id}`}>{o.name}</a>{' '}
                    <span style={{ color: 'var(--lw-dim)' }}>
                      · {o._count.users} {o._count.users === 1 ? 'person' : 'people'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <CreateOrgForm station={s.key} />
          </section>

          <section style={PANEL}>
            <h2 style={H2}>3. Invite someone</h2>
            <p style={P}>
              They get a branded email with a link to choose their own password (single use, valid 7 days). Passwords are never emailed. To reset
              someone’s password, re-send their invite below.
            </p>
            <InviteForm orgs={orgs.map((o) => ({ id: o.id, name: o.name }))} />
          </section>

          <DataTable
            title="People and activity"
            empty="No one has been invited yet."
            columns={[
              { key: 'person', label: 'Person' },
              { key: 'org', label: 'Organization' },
              { key: 'seen', label: 'Last seen' },
              { key: 'logins', label: 'Sessions', numeric: true },
              { key: 'minutes', label: 'Active min', numeric: true },
              { key: 'opened', label: 'Carriers opened', numeric: true },
              { key: 'notes', label: 'Notes added', numeric: true },
              { key: 'exports', label: 'Exports', numeric: true },
              { key: 'terms', label: 'Terms accepted' },
              { key: 'actions', label: '' },
            ]}
            rows={people.map((u) => ({
              person: (
                <span>
                  <b style={{ fontWeight: 500, color: 'var(--lw-fg)' }}>{u.name}</b>
                  <br />
                  <span style={{ color: 'var(--lw-dim)', fontSize: 13 }}>{u.email}</span>
                  <span style={{ fontSize: 13 }}>
                    {' · '}
                    <a href={withStation(`/admin/analytics/linehaulstation?user=${u.id}`, s)}>Usage</a>
                  </span>
                  {!u.active ? <span style={{ color: '#e2706a', fontSize: 13 }}> · deactivated</span> : null}
                  {u.active && !u.hasPassword ? (
                    <span style={{ color: 'var(--lw-faint)', fontSize: 13 }}>
                      {' '}
                      · {u.inviteExpires ? `invited, link valid until ${when(u.inviteExpires, false)}` : 'invite expired'}
                    </span>
                  ) : null}
                </span>
              ),
              org: u.orgName,
              seen: u.lastSeen ? when(u.lastSeen) : '—',
              logins: u.logins,
              minutes: u.activeMinutes,
              opened: u.carriersOpened,
              notes: u.notesAdded,
              exports: u.exports,
              terms: u.termsVersion ? (
                <span style={{ color: u.termsCurrent ? undefined : '#e2706a' }}>
                  Terms v{u.termsVersion}, Privacy v{u.privacyVersion}
                  <br />
                  <span style={{ fontSize: 13, color: 'var(--lw-dim)' }}>{when(u.acceptedAt)}</span>
                  {!u.termsCurrent ? <b style={{ display: 'block', fontWeight: 500, fontSize: 13 }}>Old version: asked again at next visit</b> : null}
                </span>
              ) : (
                '—'
              ),
              actions: (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <ReinviteButton userId={u.id} label={u.hasPassword ? 'Reset password' : 'Re-send invite'} />
                  <form action={setUserActive}>
                    <input type="hidden" name="userId" value={u.id} />
                    <input type="hidden" name="active" value={u.active ? 'false' : 'true'} />
                    <button type="submit" style={ghost}>
                      {u.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </form>
                </div>
              ),
            }))}
          />
        </div>
      </div>
    </div>
  )
}
