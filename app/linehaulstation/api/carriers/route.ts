import { STATIONS } from '@/lib/linehaulstation/stations'
import { carriersGET } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const GET = carriersGET(STATIONS.linehaulstation)
