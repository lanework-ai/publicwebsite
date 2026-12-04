import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { BASE, MIN_PASSWORD_LENGTH } from '@/lib/linehaulstation/config'
import { hashPassword, sha256 } from '@/lib/linehaulstation/crypto'
import { clientIp, sameOrigin, seeOther } from '@/lib/linehaulstation/http'
import { setSessionCookie } from '@/lib/linehaulstation/auth'
import { PRIVACY, TERMS } from '@/lib/linehaulstation/legal'
import { completeSignIn } from '@/lib/linehaulstation/signin'
import { recordEvent } from '@/lib/linehaulstation/track'

export const dynamic = 'force-dynamic'

/**
 * Completes an invite. Opening the invite link (GET) only checks the token; the
 * token is used up HERE, in the same transaction that sets the password and records
 * the terms acceptance. So an email security scanner opening the link first
 * (Outlook Safe Links and the like) can't burn it.
 */
export async function POST(req: NextRequest) {
  const form = await req.formData()
  const token = String(form.get('token') ?? '').slice(0, 200)
  const back = (code: string) => seeOther(`${BASE}/invite/${encodeURIComponent(token)}?error=${code}`)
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
    include: { user: { include: { org: { select: { name: true } } } } },
  })
  if (!invite || invite.usedAt || invite.revokedAt || invite.expiresAt < new Date() || !invite.user.active) {
    return back('invalid')
  }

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

  const { token: session } = await completeSignIn(invite.user)
  const res = seeOther(`${BASE}/shortlist`)
  setSessionCookie(res, session)
  return res
}
