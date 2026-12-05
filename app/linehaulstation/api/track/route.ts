import { STATIONS } from '@/lib/linehaulstation/stations'
import { trackPOST } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const POST = trackPOST(STATIONS.linehaulstation)
