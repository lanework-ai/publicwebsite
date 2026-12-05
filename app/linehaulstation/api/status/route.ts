import { STATIONS } from '@/lib/linehaulstation/stations'
import { statusPUT } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const PUT = statusPUT(STATIONS.linehaulstation)
