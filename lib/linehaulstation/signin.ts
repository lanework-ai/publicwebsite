import 'server-only'
import { prisma } from '@/lib/prisma'
import { renderStationSigninAlert, sendStationEmail, stationAlertRecipient } from '@/lib/labs-email'
import { createSession } from './auth'
import { isCurrent } from './legal'
import { chicagoDate, chicagoDayBounds, formatChicago } from './time'
import { recordEvent } from './track'

type SignInUser = { id: string; name: string; email: string; orgId: string; org: { name: string } }

/**
 * Everything that happens on a successful sign-in, from the login form or a
 * completed invite: the "first sign-in today" alert, the login event, a new
 * session. Returns the session token and where to send the person next.
 */
export async function completeSignIn(user: SignInUser): Promise<{ token: string; termsCurrent: boolean }> {
  const { start } = chicagoDayBounds(chicagoDate())
  const [earlierToday, latest] = await Promise.all([
    prisma.stationEvent.count({ where: { userId: user.id, event: 'login', at: { gte: start } } }),
    prisma.stationTermsAcceptance.findFirst({ where: { userId: user.id }, orderBy: { acceptedAt: 'desc' } }),
  ])
  const token = await createSession(user.id)
  await recordEvent({ id: user.id, orgId: user.orgId }, 'login')

  if (earlierToday === 0 && process.env.STATION_SIGNIN_ALERTS !== 'off') {
    const to = stationAlertRecipient()
    if (to) {
      const msg = renderStationSigninAlert({ name: user.name, orgName: user.org.name, email: user.email, when: formatChicago(new Date()) })
      // A failed alert must never block someone signing in.
      await sendStationEmail({ ...msg, to }).catch(() => undefined)
    }
  }
  return { token, termsCurrent: isCurrent(latest?.termsVersion, latest?.privacyVersion) }
}
