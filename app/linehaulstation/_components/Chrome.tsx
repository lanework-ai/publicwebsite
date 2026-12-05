import type { ReactNode } from 'react'

// Shared header and footer for the portal's React pages. Links that leave the
// portal are plain <a> elements (never next/link), so crossing between the portal
// and the public site is always a full page load with that page's own headers.

export function LaneMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect x="6" y="11.2" width="26" height="3.6" rx="1.8" fill="var(--logo-1)" />
      <rect x="6" y="18.4" width="18" height="3.6" rx="1.8" fill="var(--logo-2)" />
      <rect x="6" y="25.6" width="12" height="3.6" rx="1.8" fill="var(--logo-3)" />
    </svg>
  )
}

export function LegalLinks() {
  return (
    <>
      <a href="/linehaulstation/terms" target="_blank" rel="noopener">
        Terms of Use
      </a>{' '}
      ·{' '}
      <a href="/linehaulstation/privacy" target="_blank" rel="noopener">
        Privacy Notice
      </a>
    </>
  )
}

export function PortalPage({ children, footerNote }: { children: ReactNode; footerNote?: ReactNode }) {
  return (
    <>
      <header className="lhs-head">
        <div className="lhs-wrap">
          <a className="lhs-brand" href="/linehaulstation/shortlist" aria-label="Lanework, Linehaul Station home">
            <LaneMark size={34} />
            <span className="lhs-word" aria-hidden="true">LANEWORK</span>
          </a>
        </div>
      </header>
      <main className="lhs-main" id="main">
        <div className="lhs-wrap">{children}</div>
      </main>
      <footer className="lhs-foot">
        <div className="lhs-wrap">
          <p>{footerNote}</p>
          <p>
            <LegalLinks />
          </p>
        </div>
      </footer>
    </>
  )
}

export function Message({ tone = 'err', children }: { tone?: 'err' | 'ok'; children: ReactNode }) {
  return (
    <p className={`lhs-msg ${tone}`} role={tone === 'err' ? 'alert' : 'status'}>
      {children}
    </p>
  )
}

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
