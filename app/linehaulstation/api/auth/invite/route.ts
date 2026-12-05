import { STATIONS } from '@/lib/linehaulstation/stations'
import { invitePOST } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const POST = invitePOST(STATIONS.linehaulstation)
