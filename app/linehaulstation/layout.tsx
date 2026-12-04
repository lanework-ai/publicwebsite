import type { Metadata } from 'next'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import './portal.css'

export const metadata: Metadata = {
  title: 'Linehaul Station · Lanework',
  robots: { index: false, follow: false },
  // The root layout points every page's canonical at the homepage; not these.
  alternates: { canonical: null },
}

// Every portal page renders per request, so Next can stamp the CSP nonce that
// middleware.ts generates on its scripts.
export const dynamic = 'force-dynamic'

// Applies the theme and text size saved by the shortlist page before first paint.
// It sets them on this wrapper (not <html>) so the root layout's hydration isn't affected.
const PREFS = `(function(){var r=document.currentScript.parentElement;try{if(localStorage.getItem('lw-theme')==='light')r.setAttribute('data-theme','light');var z=parseFloat(localStorage.getItem('lw-text-size'));if(z>=0.9&&z<=2)r.style.setProperty('--z',String(z))}catch(e){}})()`

export default async function LinehaulStationLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined
  return (
    <div className="ll-root lhs" data-theme="dark" suppressHydrationWarning>
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: PREFS }} />
      {children}
    </div>
  )
}
