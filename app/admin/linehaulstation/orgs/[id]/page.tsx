import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { DataTable } from '@/components/Analytics/charts'
import { getBook } from '@/lib/linehaulstation/book'
import { carriers } from '@/lib/linehaulstation/dataset'
import { STATIONS, isStationKey } from '@/lib/linehaulstation/stations'
import { formatInZone } from '@/lib/linehaulstation/time'
import { DeleteOrgForm } from '../../forms'

export const metadata: Metadata = { title: 'Organization · Station admin', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

const STATUS: Record<string, string> = { none: 'Not reviewed', 'to-contact': 'To contact', contacted: 'Contacted', 'not-fit': 'Not a fit' }

/** One organization's shared notes and statuses, as its people see them. */
export default async function OrgView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const org = await prisma.stationOrg.findUnique({ where: { id } })
  if (!org) notFound()
  const s = STATIONS[isStationKey(org.station) ? org.station : 'linehaulstation']
  const when = (d: Date | string | null | undefined) => formatInZone(d, s.timeZone)
  const back = s.key === 'linehaulstation' ? '/admin/linehaulstation' : `/admin/linehaulstation?station=${s.key}`

  const [book, rows] = await Promise.all([getBook(org.id), carriers(s.key)])
  const name = new Map(rows.map((c) => [String(c.dot), String(c.n)]))
  const entries = Object.entries(book)
    .filter(([, e]) => e.status !== 'none' || e.notes.some((n) => n.kind === 'reviewer'))
    .sort((a, b) => (b[1].statusAt || '').localeCompare(a[1].statusAt || ''))

  const counts = Object.values(book).reduce<Record<string, number>>((acc, e) => ((acc[e.status] = (acc[e.status] || 0) + 1), acc), {})
  const reviewerNotes = Object.values(book).reduce((n, e) => n + e.notes.filter((x) => x.kind === 'reviewer').length, 0)

  return (
    <div className="ll-root">
      <div className="ll-section" style={{ paddingTop: 40, paddingBottom: 64 }}>
        <p style={{ margin: '0 0 8px' }}>
          <a href={back}>← {s.name} admin</a>
        </p>
        <h1 style={{ fontSize: 'var(--text-h2)', fontWeight: 500, margin: '0 0 8px' }}>{org.name}</h1>
        <p style={{ fontSize: 14, color: 'var(--lw-muted)', margin: '0 0 24px' }}>
          {counts['to-contact'] || 0} to contact · {counts.contacted || 0} contacted · {counts['not-fit'] || 0} not a fit · {reviewerNotes} reviewer notes
        </p>
        <div style={{ display: 'grid', gap: 16 }}>
          <DataTable
            title="Carriers with a status or reviewer notes"
            empty="Nobody has set a status or added a note yet."
            columns={[
              { key: 'carrier', label: 'Carrier' },
              { key: 'status', label: 'Status' },
              { key: 'notes', label: 'Notes' },
            ]}
            rows={entries.map(([dot, e]) => ({
              carrier: (
                <span>
                  {name.get(dot) || 'Unknown carrier'}
                  <br />
                  <span style={{ color: 'var(--lw-dim)', fontSize: 13 }}>USDOT {dot}</span>
                </span>
              ),
              status: (
                <span>
                  {STATUS[e.status] || e.status}
                  {e.statusBy ? (
                    <span style={{ display: 'block', color: 'var(--lw-dim)', fontSize: 13 }}>
                      {e.statusBy}, {when(e.statusAt)}
                    </span>
                  ) : null}
                </span>
              ),
              notes: (
                <div style={{ display: 'grid', gap: 8, maxWidth: 640 }}>
                  {e.notes.map((n) => (
                    <div key={n.id}>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{n.text}</div>
                      <div style={{ color: 'var(--lw-dim)', fontSize: 13 }}>
                        {n.by}, {n.kind === 'web' ? 'November 2026' : when(n.at)}
                        {n.edited ? ` · edited${n.editedBy ? ` by ${n.editedBy}` : ''}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              ),
            }))}
          />
          <section style={{ background: 'var(--lw-panel)', border: '1px solid var(--lw-line-2)', borderRadius: 10, padding: 20 }}>
            <h2 style={{ fontSize: 16, fontWeight: 500, margin: '0 0 8px' }}>Delete this organization</h2>
            <p style={{ fontSize: 14, color: 'var(--lw-muted)', margin: '0 0 12px' }}>
              Removes its people, notes, statuses and activity for good. Meant for test organizations.
            </p>
            <DeleteOrgForm orgId={org.id} name={org.name} />
          </section>
        </div>
      </div>
    </div>
  )
}
