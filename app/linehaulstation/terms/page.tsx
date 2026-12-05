import { STATIONS } from '@/lib/linehaulstation/stations'
import { TermsPage } from '../../_station/pages'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Terms of Use · Linehaul Station' }

export default function Page() {
  return <TermsPage s={STATIONS.linehaulstation} />
}
