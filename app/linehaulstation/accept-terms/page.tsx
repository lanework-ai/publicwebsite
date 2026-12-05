import { STATIONS } from '@/lib/linehaulstation/stations'
import { AcceptTermsPage } from '../../_station/pages'

export const dynamic = 'force-dynamic'

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <AcceptTermsPage s={STATIONS.linehaulstation} searchParams={searchParams} />
}
