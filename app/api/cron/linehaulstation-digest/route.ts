import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { renderStationDigest, sendStationEmail, stationAlertRecipient, stationCopy, type DigestPerson } from '@/lib/labs-email'
import { safeEqualString } from '@/lib/linehaulstation/crypto'
import { publicOrigin } from '@/lib/linehaulstation/http'
import { STATION_LIST, type StationConfig, type StationKey } from '@/lib/linehaulstation/stations'
import { chicagoDate, dayBounds, previousDay } from '@/lib/linehaulstation/time'

export const dynamic = 'force-dynamic'

/**
 * Daily station portal digests plus housekeeping. Called by the existing daily
 * Netlify scheduled function (netlify/functions/drip-tick.mts, 14:00 UTC), so no
 * extra scheduled function is needed: that is 8 am Chicago in winter and 9 am in
 * summer (7 am in Arizona). It reports the previous day, runs at most once per day
 * (digest_runs) for all stations together, and sends a station nothing when it
 * had no client activity.
 */
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const auth = req.headers.get('authorization') || ''
  if (!secret || !safeEqualString(auth, `Bearer ${secret}`)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  // Housekeeping: expired sessions, long-dead invites, and old rate-limit rows.
  const now = Date.now()
  const [sessions, invites, attempts] = await Promise.all([
    prisma.stationSession.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
    prisma.stationInvite.deleteMany({ where: { expiresAt: { lt: new Date(now - 30 * 86400000) } } }),
    prisma.stationLoginAttempt.deleteMany({ where: { at: { lt: new Date(now - 86400000) } } }),
  ])
  const cleaned = { sessions: sessions.count, invites: invites.count, loginAttempts: attempts.count }

  if (process.env.STATION_DIGEST === 'off') return NextResponse.json({ ok: true, digest: 'off', cleaned })

  const day = previousDay(chicagoDate())
  const claimed = await prisma.$executeRaw`
    INSERT INTO linehaulstation.digest_runs (day, sent) VALUES (${day}::date, false) ON CONFLICT (day) DO NOTHING`
  if (claimed === 0) return NextResponse.json({ ok: true, digest: 'already ran', day, cleaned })

  // One email per station that had client activity, each covering that station's
  // own calendar day (Chicago for West Memphis, Arizona for Kingman). At 14:00 UTC
  // "yesterday" is the same date in both.
  const pretty = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
  const to = stationAlertRecipient()
  const results: { station: StationKey; digest: 'sent' | 'failed' | 'no activity'; people: number; error?: string }[] = []
  for (const s of STATION_LIST) {
    const people = await activeYesterday(s, day)
    if (!people.length) {
      results.push({ station: s.key, digest: 'no activity', people: 0 })
      continue
    }
    const adminUrl = `${publicOrigin(req.headers)}/admin/linehaulstation${s.key === 'linehaulstation' ? '' : `?station=${s.key}`}`
    const msg = renderStationDigest({ station: stationCopy(s), day: pretty, people, adminUrl })
    const sent = to ? await sendStationEmail({ ...msg, to }) : { ok: false, error: 'no recipient (STATION_ALERT_EMAIL / ADMIN_EMAIL)' }
    results.push({ station: s.key, digest: sent.ok ? 'sent' : 'failed', people: people.length, error: sent.ok ? undefined : sent.error })
  }

  const people = results.reduce((n, r) => n + r.people, 0)
  const anyFailed = results.some((r) => r.digest === 'failed')
  const digest = !people ? 'no activity' : anyFailed ? 'failed' : 'sent'
  const summary = results
    .map((r) => `${r.station}: ${r.digest === 'sent' ? `${r.people} active` : r.digest === 'failed' ? `failed: ${r.error}` : 'no activity'}`)
    .join('; ')
  await prisma.stationDigestRun.update({
    where: { day: new Date(`${day}T00:00:00Z`) },
    data: { sent: digest === 'sent', summary },
  })
  return NextResponse.json({ ok: !anyFailed, digest, day, people, stations: results, cleaned })
}

/** People at the station's organizations with any usage on `day` (the station's own calendar day). */
async function activeYesterday(s: StationConfig, day: string): Promise<DigestPerson[]> {
  const { start, end } = dayBounds(day, s.timeZone)
  const rows = await prisma.$queryRaw<
    { name: string; org_name: string; seconds: number | null; opened: bigint; notes: bigint; statuses: bigint; exports: bigint; events: bigint }[]
  >`
    SELECT u.name, o.name AS org_name, da.seconds,
           count(e.id) FILTER (WHERE e.event = 'carrier_open') AS opened,
           count(e.id) FILTER (WHERE e.event = 'note_added') AS notes,
           count(e.id) FILTER (WHERE e.event = 'status_changed') AS statuses,
           count(e.id) FILTER (WHERE e.event = 'export_csv') AS exports,
           count(e.id) AS events
    FROM linehaulstation.users u
    JOIN linehaulstation.orgs o ON o.id = u.org_id AND o.station = ${s.key}
    LEFT JOIN linehaulstation.daily_active da ON da.user_id = u.id AND da.day = ${day}::date
    LEFT JOIN linehaulstation.events e ON e.user_id = u.id AND e.at >= ${start} AND e.at < ${end}
    GROUP BY u.id, u.name, o.name, da.seconds
    HAVING count(e.id) > 0 OR coalesce(da.seconds, 0) > 0
    ORDER BY o.name, u.name`
  return rows.map((r) => ({
    name: r.name,
    orgName: r.org_name,
    activeMinutes: Math.round((r.seconds ?? 0) / 60),
    carriersOpened: Number(r.opened),
    notesAdded: Number(r.notes),
    statusChanges: Number(r.statuses),
    exports: Number(r.exports),
  }))
}

export const GET = handle
export const POST = handle
