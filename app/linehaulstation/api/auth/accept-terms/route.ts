import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { BASE, SESSION_COOKIE } from '@/lib/linehaulstation/config'
import { userFromToken } from '@/lib/linehaulstation/auth'
import { clientIp, sameOrigin, seeOther } from '@/lib/linehaulstation/http'
import { PRIVACY, TERMS } from '@/lib/linehaulstation/legal'
import { recordEvent } from '@/lib/linehaulstation/track'

export const dynamic = 'force-dynamic'

/** Re-acceptance after a version change. Inserts a new row; never overwrites. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return seeOther(`${BASE}/accept-terms?error=expired`)
  const user = await userFromToken(req.cookies.get(SESSION_COOKIE)?.value)
  if (!user) return seeOther(`${BASE}/login`)

  const form = await req.formData()
  if (form.get('agree') !== 'yes') return seeOther(`${BASE}/accept-terms?error=agree`)

  await prisma.stationTermsAcceptance.create({
    data: {
      userId: user.id,
      termsVersion: TERMS.version,
      privacyVersion: PRIVACY.version,
      ip: clientIp(req),
      userAgent: (req.headers.get('user-agent') || '').slice(0, 500),
    },
  })
  await recordEvent(user, 'terms_accepted', { terms: TERMS.version, privacy: PRIVACY.version })
  return seeOther(`${BASE}/shortlist`)
}
