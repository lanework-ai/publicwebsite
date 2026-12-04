import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/linehaulstation/auth'
import { PRIVACY, TERMS } from '@/lib/linehaulstation/legal'
import { LegalLinks, Message, PortalPage, one } from '../_components/Chrome'

export const dynamic = 'force-dynamic'

/**
 * Shown after sign-in when either document's version has changed since the
 * person last accepted. Until they accept, the only other option is signing out.
 */
export default async function AcceptTermsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await currentUser()
  if (!user) redirect('/linehaulstation/login')
  if (user.termsCurrent) redirect('/linehaulstation/shortlist')

  const q = await searchParams
  const code = one(q.error)
  const changes = process.env.STATION_TERMS_CHANGES?.trim()

  return (
    <PortalPage>
      <section className="lhs-card lhs-narrow" aria-labelledby="terms-title">
        <h1 id="terms-title">We&rsquo;ve updated our terms</h1>
        <p>
          Hi {user.name}. Before you continue, please read and accept the current Terms of Use (version {TERMS.version}) and
          Privacy Notice (version {PRIVACY.version}).
        </p>
        {changes ? (
          <p>
            <b>What changed:</b> {changes}
          </p>
        ) : null}
        {code === 'agree' ? <Message>Please tick the box to agree to the Terms of Use and Privacy Notice before you continue.</Message> : null}
        {code === 'expired' ? <Message>That page had expired. Please try again.</Message> : null}
        <form method="post" action="/linehaulstation/api/auth/accept-terms">
          <div className="lhs-check">
            <input id="agree" name="agree" type="checkbox" value="yes" required />
            <label htmlFor="agree">
              I have read and agree to the <LegalLinks />.
            </label>
          </div>
          <button className="lhs-btn wide" type="submit">
            Accept and continue
          </button>
        </form>
        <form method="post" action="/linehaulstation/api/auth/logout" style={{ marginTop: 14 }}>
          <button className="lhs-btn ghost wide" type="submit">
            Sign out
          </button>
        </form>
      </section>
    </PortalPage>
  )
}
