import 'server-only'
import { headers } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { INVITE_DAYS } from './config'
import { newToken, safeEqualString } from './crypto'
import { isCurrent } from './legal'
import type { StationKey } from './stations'

/**
 * Admin Server Actions re-check the same Basic Auth that middleware.ts enforces on
 * /admin. Server Action ids are not tied to one route, so the gate is repeated
 * here rather than trusted to the path alone.
 */
export async function assertAdmin(): Promise<void> {
  const user = process.env.ADMIN_USER
  const pass = process.env.ADMIN_PASSWORD
  if (!user || !pass) {
    if (process.env.NODE_ENV === 'production') throw new Error('Admin is not configured.')
    return // local dev convenience, same as middleware.ts
  }
  const auth = (await headers()).get('authorization') || ''
  const [scheme, encoded] = auth.split(' ')
  if (scheme !== 'Basic' || !encoded) throw new Error('Not authorized.')
  const decoded = Buffer.from(encoded, 'base64').toString('utf8')
  const i = decoded.indexOf(':')
  if (i < 0 || !safeEqualString(decoded.slice(0, i), user) || !safeEqualString(decoded.slice(i + 1), pass)) {
    throw new Error('Not authorized.')
  }
}

/**
 * Creates (or re-sends for) a person's invite. Earlier invites are cancelled and
 * their sessions ended, which is also how a password reset works: they choose a
 * new password from the fresh link.
 */
export async function issueInvite(userId: string): Promise<string> {
  const { token, hash } = newToken()
  await prisma.$transaction([
    prisma.stationInvite.updateMany({ where: { userId, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.stationSession.deleteMany({ where: { userId } }),
    prisma.stationInvite.create({ data: { userId, tokenHash: hash, expiresAt: new Date(Date.now() + INVITE_DAYS * 86400000) } }),
  ])
  return token
}

export type ActivityRow = {
  id: string
  name: string
  email: string
  active: boolean
  hasPassword: boolean
  orgId: string
  orgName: string
  lastSeen: Date | null
  logins: number
  activeMinutes: number
  carriersOpened: number
  notesAdded: number
  statusChanges: number
  exports: number
  termsVersion: string | null
  privacyVersion: string | null
  acceptedAt: Date | null
  termsCurrent: boolean
  inviteExpires: Date | null
}

type RawRow = {
  id: string; name: string; email: string; active: boolean; has_password: boolean; org_id: string; org_name: string
  last_seen: Date | null; logins: bigint; active_seconds: bigint; carriers_opened: bigint; notes_added: bigint
  status_changes: bigint; exports: bigint; terms_version: string | null; privacy_version: string | null
  accepted_at: Date | null; invite_expires: Date | null
}

/** One row per person at one station: the activity table on /admin/linehaulstation. */
export async function activity(station: StationKey, orgId?: string): Promise<ActivityRow[]> {
  const rows = await prisma.$queryRaw<RawRow[]>`
    SELECT u.id, u.name, u.email, u.active, (u.password_hash IS NOT NULL) AS has_password,
           o.id AS org_id, o.name AS org_name,
           ev.last_seen, ev.logins, ev.carriers_opened, ev.notes_added, ev.status_changes, ev.exports,
           coalesce(da.seconds, 0) AS active_seconds,
           t.terms_version, t.privacy_version, t.accepted_at,
           inv.expires_at AS invite_expires
    FROM linehaulstation.users u
    JOIN linehaulstation.orgs o ON o.id = u.org_id AND o.station = ${station}
    LEFT JOIN LATERAL (
      SELECT max(at) AS last_seen,
             count(*) FILTER (WHERE event = 'login') AS logins,
             count(*) FILTER (WHERE event = 'carrier_open') AS carriers_opened,
             count(*) FILTER (WHERE event = 'note_added') AS notes_added,
             count(*) FILTER (WHERE event = 'status_changed') AS status_changes,
             count(*) FILTER (WHERE event = 'export_csv') AS exports
      FROM linehaulstation.events e WHERE e.user_id = u.id
    ) ev ON true
    LEFT JOIN LATERAL (SELECT sum(seconds) AS seconds FROM linehaulstation.daily_active d WHERE d.user_id = u.id) da ON true
    LEFT JOIN LATERAL (
      SELECT terms_version, privacy_version, accepted_at FROM linehaulstation.terms_acceptances
      WHERE user_id = u.id AND station = ${station} ORDER BY accepted_at DESC LIMIT 1
    ) t ON true
    LEFT JOIN LATERAL (
      SELECT max(expires_at) AS expires_at FROM linehaulstation.invites i
      WHERE i.user_id = u.id AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    ) inv ON true
    WHERE ${orgId ?? null}::uuid IS NULL OR u.org_id = ${orgId ?? null}::uuid
    ORDER BY o.name, u.name`
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    active: r.active,
    hasPassword: r.has_password,
    orgId: r.org_id,
    orgName: r.org_name,
    lastSeen: r.last_seen,
    logins: Number(r.logins ?? 0),
    activeMinutes: Math.round(Number(r.active_seconds ?? 0) / 60),
    carriersOpened: Number(r.carriers_opened ?? 0),
    notesAdded: Number(r.notes_added ?? 0),
    statusChanges: Number(r.status_changes ?? 0),
    exports: Number(r.exports ?? 0),
    termsVersion: r.terms_version,
    privacyVersion: r.privacy_version,
    acceptedAt: r.accepted_at,
    termsCurrent: isCurrent(station, r.terms_version, r.privacy_version),
    inviteExpires: r.invite_expires,
  }))
}
