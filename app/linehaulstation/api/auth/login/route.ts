import { STATIONS } from '@/lib/linehaulstation/stations'
import { loginPOST } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const POST = loginPOST(STATIONS.linehaulstation)
