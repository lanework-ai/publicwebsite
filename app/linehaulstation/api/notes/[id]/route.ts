import { STATIONS } from '@/lib/linehaulstation/stations'
import { noteById } from '@/lib/linehaulstation/handlers'

export const dynamic = 'force-dynamic'

const h = noteById(STATIONS.linehaulstation)
export const PATCH = h.PATCH
export const DELETE = h.DELETE
