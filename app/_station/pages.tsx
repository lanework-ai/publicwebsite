import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { prisma } from '@/lib/prisma'
import { currentUser } from '@/lib/linehaulstation/auth'
import { MIN_PASSWORD_LENGTH, SUPPORT_EMAIL } from '@/lib/linehaulstation/config'
import { sha256 } from '@/lib/linehaulstation/crypto'
import { legalDocs, type LegalDoc } from '@/lib/linehaulstation/legal'
import type { StationConfig } from '@/lib/linehaulstation/stations'
import { LegalLinks, Message, PortalPage, one } from './Chrome'
import { PrintButton } from './PrintButton'
import './portal.css'

// The station portals' React pages. Each app/<station>/**/page.tsx is a thin
// wrapper that renders one of these for its station. Route settings (dynamic,
// metadata) are written out in each wrapper, because Next reads them statically.

type Search = Promise<Record<string, string | string[] | undefined>>

const USAGE_NOTE = 'This portal records how it is used, such as sign-ins and pages viewed, so the Lanework team can support you.'

// Applies the theme and text size saved by the shortlist page before first paint.
// It sets them on this wrapper (not <html>) so the root layout's hydration isn't affected.
const PREFS = `(function(){var r=document.currentScript.parentElement;try{if(localStorage.getItem('lw-theme')==='light')r.setAttribute('data-theme','light');var z=parseFloat(localStorage.getItem('lw-text-size'));if(z>=0.9&&z<=2)r.style.setProperty('--z',String(z))}catch(e){}})()`

export async function StationLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined
  return (
    <div className="ll-root lhs" data-theme="dark" suppressHydrationWarning>
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: PREFS }} />
      {children}
    </div>
  )
}

const LOGIN_ERRORS: Record<string, string> = {
  invalid: 'Email or password is incorrect.',
  missing: 'Enter your email and password.',
  locked: `Too many attempts. Please wait 15 minutes and try again, or email ${SUPPORT_EMAIL}.`,
  expired: 'That page had expired. Please sign in again.',
}

export async function LoginPage({ s, searchParams }: { s: StationConfig; searchParams: Search }) {
  const user = await currentUser(s)
  if (user) redirect(user.termsCurrent ? `${s.base}/shortlist` : `${s.base}/accept-terms`)

  const q = await searchParams
  const error = LOGIN_ERRORS[one(q.error) ?? '']
  const signedOut = one(q.signedout) === '1'

  return (
    <PortalPage s={s} footerNote={USAGE_NOTE}>
      <div className="lhs-split">
        <section className="lhs-hero" aria-labelledby="lhs-title">
          <h1 id="lhs-title">{s.name}</h1>
          <p className="lhs-lede">{s.shortlist}</p>
          <p className="lhs-sub">{s.loginSub}</p>
        </section>

        <section className="lhs-card" aria-labelledby="signin-title">
          <h2 id="signin-title">Sign in</h2>
          {signedOut && !error ? <Message tone="ok">You have signed out.</Message> : null}
          {error ? <Message>{error}</Message> : null}
          <form method="post" action={`${s.api}/auth/login`} noValidate={false}>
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
              By signing in you agree to the <LegalLinks s={s} />.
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

const INVITE_ERRORS: Record<string, string> = {
  agree: 'Please tick the box to agree to the Terms of Use and Privacy Notice before setting your password.',
  short: `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.`,
  long: 'That password is too long. Please use 200 characters or fewer.',
  mismatch: 'The two passwords don’t match. Please type the same password in both boxes.',
  expired: 'That page had expired. Please try again.',
}

/**
 * Opening this page only CHECKS the invite. The token is used up when the form
 * is submitted, so a link scanner opening it first can't burn it. A link for a
 * person at another station shows as expired here.
 */
export async function InvitePage({
  s,
  params,
  searchParams,
}: {
  s: StationConfig
  params: Promise<{ token: string }>
  searchParams: Search
}) {
  const { token } = await params
  const q = await searchParams
  const code = one(q.error) ?? ''

  const invite =
    token && token.length <= 200
      ? await prisma.stationInvite.findUnique({
          where: { tokenHash: sha256(token) },
          select: {
            usedAt: true,
            revokedAt: true,
            expiresAt: true,
            user: { select: { name: true, email: true, active: true, org: { select: { name: true, station: true } } } },
          },
        })
      : null
  const valid =
    !!invite &&
    !invite.usedAt &&
    !invite.revokedAt &&
    invite.expiresAt > new Date() &&
    invite.user.active &&
    invite.user.org.station === s.key &&
    code !== 'invalid'

  if (!valid) {
    return (
      <PortalPage s={s}>
        <section className="lhs-card lhs-narrow">
          <h1>This invite link has expired</h1>
          <p>
            Invite links work once and last 7 days. Ask Lanework to send you a new one at{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
          </p>
          <p>
            Already set your password? <a href={`${s.base}/login`}>Sign in</a>.
          </p>
        </section>
      </PortalPage>
    )
  }

  const error = INVITE_ERRORS[code]
  return (
    <PortalPage s={s} footerNote={USAGE_NOTE}>
      <section className="lhs-card lhs-narrow" aria-labelledby="invite-title">
        <p className="lhs-eyebrow">{invite.user.org.name}</p>
        <h1 id="invite-title">Welcome, {invite.user.name}</h1>
        <p>
          Choose a password for <b>{invite.user.email}</b>. You&rsquo;ll use it to sign in to {s.name}.
        </p>
        {error ? <Message>{error}</Message> : null}
        <form method="post" action={`${s.api}/auth/invite`}>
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
              I have read and agree to the <LegalLinks s={s} />.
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

/**
 * Shown after sign-in when either document's version has changed since the
 * person last accepted. Until they accept, the only other option is signing out.
 */
export async function AcceptTermsPage({ s, searchParams }: { s: StationConfig; searchParams: Search }) {
  const user = await currentUser(s)
  if (!user) redirect(`${s.base}/login`)
  if (user.termsCurrent) redirect(`${s.base}/shortlist`)

  const q = await searchParams
  const code = one(q.error)
  const changes = process.env.STATION_TERMS_CHANGES?.trim()
  const { TERMS, PRIVACY } = legalDocs(s.key)

  return (
    <PortalPage s={s}>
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
        <form method="post" action={`${s.api}/auth/accept-terms`}>
          <div className="lhs-check">
            <input id="agree" name="agree" type="checkbox" value="yes" required />
            <label htmlFor="agree">
              I have read and agree to the <LegalLinks s={s} />.
            </label>
          </div>
          <button className="lhs-btn wide" type="submit">
            Accept and continue
          </button>
        </form>
        <form method="post" action={`${s.api}/auth/logout`} style={{ marginTop: 14 }}>
          <button className="lhs-btn ghost wide" type="submit">
            Sign out
          </button>
        </form>
      </section>
    </PortalPage>
  )
}

/** Terms of Use and Privacy Notice: public, so people can read them before agreeing. */
function LegalDocPage({ s, doc }: { s: StationConfig; doc: LegalDoc }) {
  return (
    <PortalPage s={s}>
      <article className="lhs-doc">
        <div className="lhs-docmeta">
          <span>
            Version {doc.version}
            {doc.effective ? ` · Effective ${doc.effective}` : ''}
          </span>
          <PrintButton />
        </div>
        {/* Trusted, committed markdown, rendered exactly as written. */}
        <div className="lhs-prose" dangerouslySetInnerHTML={{ __html: doc.html }} />
      </article>
    </PortalPage>
  )
}

export function TermsPage({ s }: { s: StationConfig }) {
  return <LegalDocPage s={s} doc={legalDocs(s.key).TERMS} />
}

export function PrivacyPage({ s }: { s: StationConfig }) {
  return <LegalDocPage s={s} doc={legalDocs(s.key).PRIVACY} />
}

export function StationNotFound({ s }: { s: StationConfig }) {
  return (
    <PortalPage s={s}>
      <section className="lhs-card lhs-narrow">
        <h1>Page not found</h1>
        <p>That page doesn&rsquo;t exist on {s.name}.</p>
        <p>
          <a className="lhs-btn" href={`${s.base}/shortlist`}>
            Go to the carrier shortlist
          </a>
        </p>
      </section>
    </PortalPage>
  )
}

/** Any unknown portal address renders the portal's own 404, not the public site's. */
export function UnknownPage(): never {
  notFound()
}
