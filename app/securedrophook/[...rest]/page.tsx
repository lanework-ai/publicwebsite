import { UnknownPage } from '../../_station/pages'

export const dynamic = 'force-dynamic'

// Any unknown portal address renders this portal's own 404 (../not-found.tsx),
// not the public site's, so the public layout extras never load inside the portal.
export default function Unknown() {
  UnknownPage()
}
