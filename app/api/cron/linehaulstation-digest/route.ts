import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { renderStationDigest, sendStationEmail, stationAlertRecipient, type DigestPerson } from '@/lib/labs-email'
import { safeEqualString } from '@/lib/linehaulstation/crypto'
import { publicOrigin } from '@/lib/linehaulstation/http'
import { chicagoDate, chicagoDayBounds, previousDay } from '@/lib/linehaulstation/time'

export const dynamic = 'force-dynamic'

/**
 * Daily Linehaul Station digest plus housekeeping. Called by the existing daily
 * Netlify scheduled function (netlify/functions/drip-tick.mts, 14:00 UTC), so no
 * extra scheduled function is needed: that is 8 am Chicago in winter and 9 am in
 * summer. It reports the previous Chicago day, sends at most once per day
 * (digest_runs), and sends nothing when there was no client activity.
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

  const { start, end } = chicagoDayBounds(day)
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
    JOIN linehaulstation.orgs o ON o.id = u.org_id
    LEFT JOIN linehaulstation.daily_active da ON da.user_id = u.id AND da.day = ${day}::date
    LEFT JOIN linehaulstation.events e ON e.user_id = u.id AND e.at >= ${start} AND e.at < ${end}
    GROUP BY u.id, u.name, o.name, da.seconds
    HAVING count(e.id) > 0 OR coalesce(da.seconds, 0) > 0
    ORDER BY o.name, u.name`

  if (!rows.length) {
    await prisma.stationDigestRun.update({ where: { day: new Date(`${day}T00:00:00Z`) }, data: { summary: 'no activity' } })
    return NextResponse.json({ ok: true, digest: 'no activity', day, cleaned })
  }

  const people: DigestPerson[] = rows.map((r) => ({
    name: r.name,
    orgName: r.org_name,
    activeMinutes: Math.round((r.seconds ?? 0) / 60),
    carriersOpened: Number(r.opened),
    notesAdded: Number(r.notes),
    statusChanges: Number(r.statuses),
    exports: Number(r.exports),
  }))
  const to = stationAlertRecipient()
  const pretty = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
  const msg = renderStationDigest({ day: pretty, people, adminUrl: `${publicOrigin(req.headers)}/admin/linehaulstation` })
  const sent = to ? await sendStationEmail({ ...msg, to }) : { ok: false, error: 'no recipient (STATION_ALERT_EMAIL / ADMIN_EMAIL)' }
  await prisma.stationDigestRun.update({
    where: { day: new Date(`${day}T00:00:00Z`) },
    data: { sent: sent.ok, summary: sent.ok ? `${people.length} active` : `failed: ${sent.error}` },
  })
  return NextResponse.json({ ok: sent.ok, digest: sent.ok ? 'sent' : 'failed', day, people: people.length, cleaned })
}

export const GET = handle
export const POST = handle
