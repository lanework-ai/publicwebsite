import type { NextRequest } from 'next/server'
import { BASE, SESSION_COOKIE } from '@/lib/linehaulstation/config'
import { clearSessionCookie, endSession, userFromToken } from '@/lib/linehaulstation/auth'
import { sameOrigin, seeOther } from '@/lib/linehaulstation/http'
import { recordEvent } from '@/lib/linehaulstation/track'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return seeOther(`${BASE}/shortlist`)
  const token = req.cookies.get(SESSION_COOKIE)?.value
  const user = await userFromToken(token)
  if (user) await recordEvent(user, 'logout')
  await endSession(token)
  const res = seeOther(`${BASE}/login?signedout=1`)
  clearSessionCookie(res)
  return res
}
