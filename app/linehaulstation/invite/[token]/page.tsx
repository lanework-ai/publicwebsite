import { STATIONS } from '@/lib/linehaulstation/stations'
import { InvitePage } from '../../../_station/pages'

export const dynamic = 'force-dynamic'

export default function Page(props: {
  params: Promise<{ token: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  return <InvitePage s={STATIONS.linehaulstation} {...props} />
}
