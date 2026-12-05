import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/linehaulstation/auth'
import { SUPPORT_EMAIL } from '@/lib/linehaulstation/config'
import { LegalLinks, Message, PortalPage, one } from '../_components/Chrome'

export const dynamic = 'force-dynamic'

const ERRORS: Record<string, string> = {
  invalid: 'Email or password is incorrect.',
  missing: 'Enter your email and password.',
  locked: `Too many attempts. Please wait 15 minutes and try again, or email ${SUPPORT_EMAIL}.`,
  expired: 'That page had expired. Please sign in again.',
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await currentUser()
  if (user) redirect(user.termsCurrent ? '/linehaulstation/shortlist' : '/linehaulstation/accept-terms')

  const q = await searchParams
  const error = ERRORS[one(q.error) ?? '']
  const signedOut = one(q.signedout) === '1'

  return (
    <PortalPage footerNote="This portal records how it is used, such as sign-ins and pages viewed, so the Lanework team can support you.">
      <div className="lhs-split">
        <section className="lhs-hero" aria-labelledby="lhs-title">
          <h1 id="lhs-title">Linehaul Station</h1>
          <p className="lhs-lede">West Memphis carrier shortlist</p>
          <p className="lhs-sub">
            The carriers most likely to pass through the station at Interstates 40 and 55, with Lanework&rsquo;s research
            notes, and a shared place for your team to keep notes and review statuses.
          </p>
        </section>

        <section className="lhs-card" aria-labelledby="signin-title">
          <h2 id="signin-title">Sign in</h2>
          {signedOut && !error ? <Message tone="ok">You have signed out.</Message> : null}
          {error ? <Message>{error}</Message> : null}
          <form method="post" action="/linehaulstation/api/auth/login" noValidate={false}>
            <div className="lhs-field">
              <label htmlFor="email">Email</label>
              <input className="lhs-input" id="email" name="email" type="email" autoComplete="email" required autoFocus aria-describedby="email-hint" />
              <span className="lhs-hint" id="email-hint">Use the email address your invitation was sent to.</span>
            </div>
            <div className="lhs-field">
              <label htmlFor="password">Password</label>
              <input className="lhs-input" id="password" name="password" type="password" autoComplete="current-password" required />
            </div>
            <button className="lhs-btn wide" type="submit">
              Sign in
            </button>
            <p className="lhs-fine">
              By signing in you agree to the <LegalLinks />.
            </p>
          </form>
          <p className="lhs-fine">
            Trouble signing in? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </p>
        </section>
      </div>
    </PortalPage>
  )
}
