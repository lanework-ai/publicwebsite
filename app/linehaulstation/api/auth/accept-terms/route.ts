import { STATIONS } from '@/lib/linehaulstation/stations'
import { acceptTermsPOST } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const POST = acceptTermsPOST(STATIONS.linehaulstation)
