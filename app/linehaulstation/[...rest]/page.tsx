import { notFound } from 'next/navigation'

export const dynamic = 'force-dynamic'

// Any unknown portal address renders the portal's own 404 (app/linehaulstation/not-found.tsx),
// not the public site's, so the public layout extras never load inside the portal.
export default function Unknown() {
  notFound()
}
