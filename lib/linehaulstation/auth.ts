import 'server-only'
import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { BASE, SESSION_COOKIE, SESSION_DAYS, SESSION_REFRESH_MS, cookieSecure } from './config'
import { newToken, sha256 } from './crypto'
import { isCurrent } from './legal'
import { json } from './http'

export type StationUser = {
  id: string
  name: string
  email: string
  orgId: string
  orgName: string
  sessionId: string
  termsCurrent: boolean
  /** True when this request pushed the session's sliding expiry forward. */
  refreshed: boolean
}

type Row = {
  session_id: string
  refreshed_at: Date
  user_id: string
  name: string
  email: string
  org_id: string
  org_name: string
  terms_version: string | null
  privacy_version: string | null
}

/**
 * One round trip resolves the session, the user, their organization and their
 * latest terms acceptance. This runs on every portal request, so it stays lean:
 * function compute is the largest line in the portal's Netlify credit budget.
 */
export async function userFromToken(token: string | undefined | null): Promise<StationUser | null> {
  if (!token || token.length > 200) return null
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT s.id AS session_id, s.refreshed_at, u.id AS user_id, u.name, u.email, u.org_id,
           o.name AS org_name, t.terms_version, t.privacy_version
    FROM linehaulstation.sessions s
    JOIN linehaulstation.users u ON u.id = s.user_id AND u.active
    JOIN linehaulstation.orgs o ON o.id = u.org_id
    LEFT JOIN LATERAL (
      SELECT terms_version, privacy_version FROM linehaulstation.terms_acceptances
      WHERE user_id = u.id ORDER BY accepted_at DESC LIMIT 1
    ) t ON true
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > now()
    LIMIT 1`
  const r = rows[0]
  if (!r) return null

  let refreshed = false
  if (Date.now() - new Date(r.refreshed_at).getTime() > SESSION_REFRESH_MS) {
    refreshed = true
    await prisma.$executeRaw`
      WITH s AS (
        UPDATE linehaulstation.sessions
        SET expires_at = now() + make_interval(days => ${SESSION_DAYS}), refreshed_at = now()
        WHERE id = ${r.session_id}::uuid RETURNING user_id
      )
      UPDATE linehaulstation.users SET last_seen_at = now() WHERE id IN (SELECT user_id FROM s)`
  }

  return {
    id: r.user_id,
    name: r.name,
    email: r.email,
    orgId: r.org_id,
    orgName: r.org_name,
    sessionId: r.session_id,
    termsCurrent: isCurrent(r.terms_version, r.privacy_version),
    refreshed,
  }
}

/**
 * For JSON route handlers. Returns the user, or a ready 401/403 response.
 * `allowOldTerms` is only for the handlers a person on outdated terms still needs:
 * accepting the new terms, signing out, and the usage beacon.
 */
export async function requireApiUser(
  req: NextRequest,
  opts: { allowOldTerms?: boolean } = {},
): Promise<StationUser | NextResponse> {
  const user = await userFromToken(req.cookies.get(SESSION_COOKIE)?.value)
  if (!user) return json({ error: 'signed_out' }, 401)
  if (!user.termsCurrent && !opts.allowOldTerms) return json({ error: 'terms' }, 403)
  return user
}

/** For React pages and the shortlist handler: the signed-in user, or null. */
export async function currentUser(): Promise<StationUser | null> {
  const jar = await cookies()
  return userFromToken(jar.get(SESSION_COOKIE)?.value)
}

export async function createSession(userId: string): Promise<string> {
  const { token, hash } = newToken()
  await prisma.stationSession.create({
    data: {
      userId,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86400000),
    },
  })
  await prisma.stationUser.update({ where: { id: userId }, data: { lastSeenAt: new Date() } })
  return token
}

export async function endSession(token: string | undefined | null): Promise<void> {
  if (!token) return
  await prisma.stationSession.deleteMany({ where: { tokenHash: sha256(token) } })
}

export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: 'lax',
    path: BASE,
    maxAge: SESSION_DAYS * 86400,
  })
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: 'lax',
    path: BASE,
    maxAge: 0,
  })
}
