import { STATIONS } from '@/lib/linehaulstation/stations'
import { TermsPage } from '../../_station/pages'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Terms of Use · Secure Drop Hook' }

export default function Page() {
  return <TermsPage s={STATIONS.securedrophook} />
}
