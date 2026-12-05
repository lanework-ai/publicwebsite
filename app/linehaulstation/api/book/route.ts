import { STATIONS } from '@/lib/linehaulstation/stations'
import { bookGET } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

export const GET = bookGET(STATIONS.linehaulstation)
