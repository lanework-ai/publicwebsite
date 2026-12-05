import { STATIONS } from '@/lib/linehaulstation/stations'
import { PrivacyPage } from '../../_station/pages'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Privacy Notice · Secure Drop Hook' }

export default function Page() {
  return <PrivacyPage s={STATIONS.securedrophook} />
}
