import { prisma } from '@/lib/prisma'
import { MIN_PASSWORD_LENGTH, SUPPORT_EMAIL } from '@/lib/linehaulstation/config'
import { sha256 } from '@/lib/linehaulstation/crypto'
import { LegalLinks, Message, PortalPage, one } from '../../_components/Chrome'

export const dynamic = 'force-dynamic'

const ERRORS: Record<string, string> = {
  agree: 'Please tick the box to agree to the Terms of Use and Privacy Notice before setting your password.',
  short: `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.`,
  long: 'That password is too long. Please use 200 characters or fewer.',
  mismatch: 'The two passwords don’t match. Please type the same password in both boxes.',
  expired: 'That page had expired. Please try again.',
}

/**
 * Opening this page only CHECKS the invite. The token is used up when the form
 * is submitted, so a link scanner opening it first can't burn it.
 */
export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { token } = await params
  const q = await searchParams
  const code = one(q.error) ?? ''

  const invite =
    token && token.length <= 200
      ? await prisma.stationInvite.findUnique({
          where: { tokenHash: sha256(token) },
          select: { usedAt: true, revokedAt: true, expiresAt: true, user: { select: { name: true, email: true, active: true, org: { select: { name: true } } } } },
        })
      : null
  const valid = !!invite && !invite.usedAt && !invite.revokedAt && invite.expiresAt > new Date() && invite.user.active && code !== 'invalid'

  if (!valid) {
    return (
      <PortalPage>
        <section className="lhs-card lhs-narrow">
          <h1>This invite link has expired</h1>
          <p>
            Invite links work once and last 7 days. Ask Lanework to send you a new one at{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
          </p>
          <p>
            Already set your password? <a href="/linehaulstation/login">Sign in</a>.
          </p>
        </section>
      </PortalPage>
    )
  }

  const error = ERRORS[code]
  return (
    <PortalPage footerNote="This portal records how it is used, such as sign-ins and pages viewed, so the Lanework team can support you.">
      <section className="lhs-card lhs-narrow" aria-labelledby="invite-title">
        <p className="lhs-eyebrow">{invite.user.org.name}</p>
        <h1 id="invite-title">Welcome, {invite.user.name}</h1>
        <p>
          Choose a password for <b>{invite.user.email}</b>. You&rsquo;ll use it to sign in to Linehaul Station.
        </p>
        {error ? <Message>{error}</Message> : null}
        <form method="post" action="/linehaulstation/api/auth/invite">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="email" value={invite.user.email} autoComplete="username" />
          <div className="lhs-field">
            <label htmlFor="password">New password</label>
            <input className="lhs-input" id="password" name="password" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} maxLength={200} required aria-describedby="pw-hint" />
            <span className="lhs-hint" id="pw-hint">At least {MIN_PASSWORD_LENGTH} characters. A short phrase is easy to remember.</span>
          </div>
          <div className="lhs-field">
            <label htmlFor="confirm">Type it again</label>
            <input className="lhs-input" id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} maxLength={200} required />
          </div>
          <div className="lhs-check">
            <input id="agree" name="agree" type="checkbox" value="yes" required />
            <label htmlFor="agree">
              I have read and agree to the <LegalLinks />.
            </label>
          </div>
          <button className="lhs-btn wide" type="submit">
            Set password and sign in
          </button>
        </form>
      </section>
    </PortalPage>
  )
}
