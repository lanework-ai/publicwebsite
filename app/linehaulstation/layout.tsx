import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { StationLayout } from '../_station/pages'

export const metadata: Metadata = {
  title: 'Linehaul Station · Lanework',
  robots: { index: false, follow: false },
  // The root layout points every page's canonical at the homepage; not these.
  alternates: { canonical: null },
}

// Every portal page renders per request, so Next can stamp the CSP nonce that
// middleware.ts generates on its scripts.
export const dynamic = 'force-dynamic'

export default function Layout({ children }: { children: ReactNode }) {
  return <StationLayout>{children}</StationLayout>
}
