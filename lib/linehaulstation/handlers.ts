import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { LOGIN_WINDOW_MS, MAX_FAILS_PER_ACCOUNT, MAX_FAILS_PER_IP, MAX_NOTE_CHARS, MIN_PASSWORD_LENGTH, STATUSES, type Status } from './config'
import { clearSessionCookie, endSession, requireApiUser, setSessionCookie, userFromToken } from './auth'
import { getBook, getEntry } from './book'
import { hashPassword, sha256, verifyPassword } from './crypto'
import { carriersJson, datasetInfo } from './dataset'
import { clientIp, hashIp, isDot, isUuid, json, noContent, readJson, sameOrigin, seeOther } from './http'
import { legalDocs } from './legal'
import { renderShortlist } from './shortlist'
import { completeSignIn } from './signin'
import type { StationConfig } from './stations'
import { recordBatch, recordEvent, type Batch } from './track'

// The station portals' route handlers. Each app/<station>/**/route.ts file is a
// thin wrapper that binds one of these to its station, so every station runs the
// same code. The station always comes from the route, never from the request.

type Handler = (req: NextRequest) => Promise<Response>

/* ---------- Sign-in, invites, terms, sign-out ---------- */

export function loginPOST(s: StationConfig): Handler {
  const back = (code: string) => seeOther(`${s.base}/login?error=${code}`)
  return async (req) => {
    if (!sameOrigin(req)) return back('expired')

    const form = await req.formData()
    const email = String(form.get('email') ?? '').trim().toLowerCase().slice(0, 254)
    const password = String(form.get('password') ?? '').slice(0, 200)
    if (!email || !password) return back('missing')

    const ipHash = hashIp(clientIp(req))
    const since = new Date(Date.now() - LOGIN_WINDOW_MS)

    // Failures in the last 15 minutes. For the account, only those after its most
    // recent successful sign-in count, so a correct password resets the counter.
    const [ipFails, acct] = await Promise.all([
      prisma.stationLoginAttempt.count({ where: { ipHash, success: false, at: { gt: since } } }),
      prisma.$queryRaw<{ fails: bigint }[]>`
        SELECT count(*) AS fails FROM linehaulstation.login_attempts a
        WHERE a.email = ${email} AND NOT a.success AND a.at > ${since}
          AND a.at > coalesce((SELECT max(at) FROM linehaulstation.login_attempts
                               WHERE email = ${email} AND success), '-infinity')`,
    ])
    if (ipFails >= MAX_FAILS_PER_IP || Number(acct[0]?.fails ?? 0) >= MAX_FAILS_PER_ACCOUNT) return back('locked')

    // One email can have an account at each station; this is the one for this station.
    const user = await prisma.stationUser.findUnique({
      where: { email_station: { email, station: s.key } },
      include: { org: { select: { name: true, station: true } } },
    })
    // verifyPassword does the same work for an unknown or deactivated account, so the
    // response time doesn't reveal which emails have accounts, or where.
    const here = !!user && user.active && user.org.station === s.key
    const ok = await verifyPassword(password, here ? user.passwordHash : null)
    await prisma.stationLoginAttempt.create({ data: { ipHash, email, success: ok } })
    if (!ok || !user) return back('invalid')

    const { token, termsCurrent } = await completeSignIn(s, user)
    const res = seeOther(termsCurrent ? `${s.base}/shortlist` : `${s.base}/accept-terms`)
    setSessionCookie(s, res, token)
    return res
  }
}

/**
 * Completes an invite. Opening the invite link (GET) only checks the token; the
 * token is used up HERE, in the same transaction that sets the password and records
 * the terms acceptance. So an email security scanner opening the link first
 * (Outlook Safe Links and the like) can't burn it. A link for another station's
 * person is refused before anything is used up.
 */
export function invitePOST(s: StationConfig): Handler {
  return async (req) => {
    const form = await req.formData()
    const token = String(form.get('token') ?? '').slice(0, 200)
    const back = (code: string) => seeOther(`${s.base}/invite/${encodeURIComponent(token)}?error=${code}`)
    if (!sameOrigin(req)) return back('expired')

    const password = String(form.get('password') ?? '')
    const confirm = String(form.get('confirm') ?? '')
    const agreed = form.get('agree') === 'yes'

    if (!agreed) return back('agree')
    if (password.length < MIN_PASSWORD_LENGTH) return back('short')
    if (password.length > 200) return back('long')
    if (password !== confirm) return back('mismatch')

    const invite = await prisma.stationInvite.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: { include: { org: { select: { name: true, station: true } } } } },
    })
    if (
      !invite ||
      invite.usedAt ||
      invite.revokedAt ||
      invite.expiresAt < new Date() ||
      !invite.user.active ||
      invite.user.org.station !== s.key
    ) {
      return back('invalid')
    }

    const { TERMS, PRIVACY } = legalDocs(s.key)
    const passwordHash = await hashPassword(password)
    const used = await prisma.$transaction(async (tx) => {
      // The guard makes the token single-use even if the form is submitted twice.
      const claimed = await tx.stationInvite.updateMany({
        where: { id: invite.id, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      })
      if (claimed.count !== 1) return false
      await tx.stationUser.update({ where: { id: invite.userId }, data: { passwordHash } })
      await tx.stationTermsAcceptance.create({
        data: {
          userId: invite.userId,
          station: s.key,
          termsVersion: TERMS.version,
          privacyVersion: PRIVACY.version,
          ip: clientIp(req),
          userAgent: (req.headers.get('user-agent') || '').slice(0, 500),
        },
      })
      return true
    })
    if (!used) return back('invalid')

    const who = { id: invite.user.id, orgId: invite.user.orgId }
    await recordEvent(who, 'invite_completed')
    await recordEvent(who, 'terms_accepted', { terms: TERMS.version, privacy: PRIVACY.version })

    const { token: session } = await completeSignIn(s, invite.user)
    const res = seeOther(`${s.base}/shortlist`)
    setSessionCookie(s, res, session)
    return res
  }
}

/** Re-acceptance after a version change. Inserts a new row; never overwrites. */
export function acceptTermsPOST(s: StationConfig): Handler {
  return async (req) => {
    if (!sameOrigin(req)) return seeOther(`${s.base}/accept-terms?error=expired`)
    const user = await userFromToken(s, req.cookies.get(s.cookie)?.value)
    if (!user) return seeOther(`${s.base}/login`)

    const form = await req.formData()
    if (form.get('agree') !== 'yes') return seeOther(`${s.base}/accept-terms?error=agree`)

    const { TERMS, PRIVACY } = legalDocs(s.key)
    await prisma.stationTermsAcceptance.create({
      data: {
        userId: user.id,
        station: s.key,
        termsVersion: TERMS.version,
        privacyVersion: PRIVACY.version,
        ip: clientIp(req),
        userAgent: (req.headers.get('user-agent') || '').slice(0, 500),
      },
    })
    await recordEvent(user, 'terms_accepted', { terms: TERMS.version, privacy: PRIVACY.version })
    return seeOther(`${s.base}/shortlist`)
  }
}

export function logoutPOST(s: StationConfig): Handler {
  return async (req) => {
    if (!sameOrigin(req)) return seeOther(`${s.base}/shortlist`)
    const token = req.cookies.get(s.cookie)?.value
    const user = await userFromToken(s, token)
    if (user) await recordEvent(user, 'logout')
    await endSession(token)
    const res = seeOther(`${s.base}/login?signedout=1`)
    clearSessionCookie(s, res)
    return res
  }
}

/* ---------- The shortlist page ---------- */

/**
 * The carrier shortlist: the reviewed HTML page, served only to signed-in people
 * with current terms. Middleware has already set the CSP and passed its nonce in
 * x-nonce. The person's name and their organization's notes and statuses are
 * embedded, which saves two requests per visit; the carrier data itself comes from
 * /api/carriers, which the browser can revalidate with an ETag.
 */
export function shortlistGET(s: StationConfig): Handler {
  return async (req) => {
    const token = req.cookies.get(s.cookie)?.value
    const user = await userFromToken(s, token)
    if (!user) return NextResponse.redirect(new URL(`${s.base}/login`, req.url), 303)
    if (!user.termsCurrent) return NextResponse.redirect(new URL(`${s.base}/accept-terms`, req.url), 303)

    const nonce = req.headers.get('x-nonce')
    if (!nonce) return new NextResponse('Not available.', { status: 500 })

    const html = renderShortlist(s.key, nonce, {
      me: { name: user.name, email: user.email, org: user.orgName },
      book: { carriers: await getBook(user.orgId) },
    })
    const res = new NextResponse(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    })
    // Each visit slides the session forward (at most hourly); keep the cookie in step.
    if (user.refreshed && token) setSessionCookie(s, res, token)
    return res
  }
}

/* ---------- JSON APIs ---------- */

/**
 * Cloudflare and Netlify rewrite ETags on compressed responses (W/ prefix, -df
 * suffix). Compare on the bare version, or the 304 would silently never happen.
 */
const bare = (tag: string) => tag.trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-df$/, '')

export function carriersGET(s: StationConfig): Handler {
  return async (req) => {
    const user = await requireApiUser(s, req)
    if (user instanceof Response) return user

    const info = await datasetInfo(s.key)
    if (!info) return json({ error: 'no_data' }, 404)

    const headers = {
      ETag: `"${info.version}"`,
      // Revalidate every time (the session is checked on each request), but a
      // matching ETag means no body: 67 KB saved per repeat visit.
      'Cache-Control': 'private, no-cache',
      'X-Robots-Tag': 'noindex, nofollow',
    }
    const inm = req.headers.get('if-none-match')
    if (inm && inm.split(',').some((t) => bare(t) === info.version)) {
      return new NextResponse(null, { status: 304, headers })
    }
    const body = await carriersJson(s.key, info.version)
    if (!body) return json({ error: 'no_data' }, 404)
    return new NextResponse(body, { headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } })
  }
}

/** The organization's shared notes and statuses. Re-fetched when the tab regains focus. */
export function bookGET(s: StationConfig): Handler {
  return async (req) => {
    const user = await requireApiUser(s, req)
    if (user instanceof Response) return user
    return json({ carriers: await getBook(user.orgId), at: new Date().toISOString() })
  }
}

export function meGET(s: StationConfig): Handler {
  return async (req) => {
    const user = await requireApiUser(s, req, { allowOldTerms: true })
    if (user instanceof Response) return user
    return json({ name: user.name, email: user.email, org: user.orgName, termsCurrent: user.termsCurrent })
  }
}

/** Add a note, signed with the signed-in person's name. */
export function notesPOST(s: StationConfig): Handler {
  return async (req) => {
    if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
    const user = await requireApiUser(s, req)
    if (user instanceof Response) return user

    const body = await readJson<{ dot?: unknown; text?: unknown }>(req)
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!body || !isDot(body.dot) || !text || text.length > MAX_NOTE_CHARS) return json({ error: 'invalid' }, 400)

    await prisma.stationNote.create({
      data: { orgId: user.orgId, dot: body.dot, text, byName: user.name, byUserId: user.id, kind: 'reviewer' },
    })
    return json({ dot: body.dot, entry: await getEntry(user.orgId, body.dot) })
  }
}

type NoteCtx = { params: Promise<{ id: string }> }

/** Anyone in the organization can edit or delete any of its notes, including research notes, as the page always allowed. */
export function noteById(s: StationConfig) {
  async function findNote(req: NextRequest, ctx: NoteCtx) {
    if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
    const user = await requireApiUser(s, req)
    if (user instanceof Response) return user
    const { id } = await ctx.params
    if (!isUuid(id)) return json({ error: 'not_found' }, 404)
    const note = await prisma.stationNote.findFirst({ where: { id, orgId: user.orgId, deletedAt: null } })
    if (!note) return json({ error: 'not_found' }, 404)
    return { user, note }
  }

  return {
    async PATCH(req: NextRequest, ctx: NoteCtx): Promise<Response> {
      const found = await findNote(req, ctx)
      if (found instanceof Response) return found
      const body = await readJson<{ text?: unknown }>(req)
      const text = typeof body?.text === 'string' ? body.text.trim() : ''
      if (!text || text.length > MAX_NOTE_CHARS) return json({ error: 'invalid' }, 400)

      // Last edit wins; the note records who made it.
      await prisma.stationNote.update({
        where: { id: found.note.id },
        data: { text, edited: true, editedBy: found.user.name, updatedAt: new Date() },
      })
      return json({ dot: found.note.dot, entry: await getEntry(found.user.orgId, found.note.dot) })
    },

    async DELETE(req: NextRequest, ctx: NoteCtx): Promise<Response> {
      const found = await findNote(req, ctx)
      if (found instanceof Response) return found
      // Soft delete, so a mistaken delete can be recovered from the database.
      await prisma.stationNote.update({
        where: { id: found.note.id },
        data: { deletedAt: new Date(), editedBy: found.user.name, updatedAt: new Date() },
      })
      return json({ dot: found.note.dot, entry: await getEntry(found.user.orgId, found.note.dot) })
    },
  }
}

/** Set a carrier's review status for the organization. The last write wins. */
export function statusPUT(s: StationConfig): Handler {
  return async (req) => {
    if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
    const user = await requireApiUser(s, req)
    if (user instanceof Response) return user

    const body = await readJson<{ dot?: unknown; status?: unknown }>(req)
    if (!body || !isDot(body.dot) || !STATUSES.includes(body.status as Status)) return json({ error: 'invalid' }, 400)
    const dot = body.dot
    const status = body.status as Status

    await prisma.stationStatus.upsert({
      where: { orgId_dot: { orgId: user.orgId, dot } },
      create: { orgId: user.orgId, dot, status, updatedBy: user.name },
      update: { status, updatedBy: user.name, updatedAt: new Date() },
    })
    return json({ dot, entry: await getEntry(user.orgId, dot) })
  }
}

/**
 * Batched usage events plus visible-tab seconds. The page sends one batch when the
 * tab is hidden or closed (sendBeacon), and otherwise at most every 5 minutes.
 * Allowed for people on outdated terms, so a final batch isn't lost.
 */
export function trackPOST(s: StationConfig): Handler {
  return async (req) => {
    if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
    const user = await requireApiUser(s, req, { allowOldTerms: true })
    if (user instanceof Response) return user
    const batch = await readJson<Batch>(req, 64000)
    if (!batch) return json({ error: 'invalid' }, 400)
    await recordBatch(s, user, batch)
    return noContent()
  }
}

/** Unknown portal API paths get a JSON 404, not the portal's HTML 404 page. */
export const apiNotFound = async () => json({ error: 'not_found' }, 404)
