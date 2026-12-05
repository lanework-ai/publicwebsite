import { STATIONS } from '@/lib/linehaulstation/stations'
import { StationNotFound } from '../_station/pages'

export default function PortalNotFound() {
  return <StationNotFound s={STATIONS.linehaulstation} />
}
