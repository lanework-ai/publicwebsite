import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { BASE, LOGIN_WINDOW_MS, MAX_FAILS_PER_ACCOUNT, MAX_FAILS_PER_IP } from '@/lib/linehaulstation/config'
import { verifyPassword } from '@/lib/linehaulstation/crypto'
import { clientIp, hashIp, sameOrigin, seeOther } from '@/lib/linehaulstation/http'
import { setSessionCookie } from '@/lib/linehaulstation/auth'
import { completeSignIn } from '@/lib/linehaulstation/signin'

export const dynamic = 'force-dynamic'

const back = (code: string) => seeOther(`${BASE}/login?error=${code}`)

export async function POST(req: NextRequest) {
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

  const user = await prisma.stationUser.findUnique({ where: { email }, include: { org: { select: { name: true } } } })
  // verifyPassword does the same work for an unknown or deactivated account, so
  // the response time doesn't reveal which emails have accounts.
  const ok = await verifyPassword(password, user?.active ? user.passwordHash : null)
  await prisma.stationLoginAttempt.create({ data: { ipHash, email, success: ok } })
  if (!ok || !user) return back('invalid')

  const { token, termsCurrent } = await completeSignIn(user)
  const res = seeOther(termsCurrent ? `${BASE}/shortlist` : `${BASE}/accept-terms`)
  setSessionCookie(res, token)
  return res
}
