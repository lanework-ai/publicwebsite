import { STATIONS } from '@/lib/linehaulstation/stations'
import { shortlistGET } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const GET = shortlistGET(STATIONS.linehaulstation)
