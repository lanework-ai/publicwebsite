import { STATIONS } from '@/lib/linehaulstation/stations'
import { logoutPOST } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const POST = logoutPOST(STATIONS.linehaulstation)
