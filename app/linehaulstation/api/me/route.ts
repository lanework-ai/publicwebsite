import { STATIONS } from '@/lib/linehaulstation/stations'
import { meGET } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const GET = meGET(STATIONS.linehaulstation)
