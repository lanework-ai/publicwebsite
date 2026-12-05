import { STATIONS } from '@/lib/linehaulstation/stations'
import { notesPOST } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const POST = notesPOST(STATIONS.linehaulstation)
