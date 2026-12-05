// The station portals' addresses, for the public site's components (analytics,
// pixels, site chrome) to stay out of them. Deliberately tiny and free of any
// station copy, because these components ship in public JavaScript.
// stations.ts checks that this list matches its registry.

export const STATION_BASES = ['/linehaulstation', '/securedrophook'] as const

export function isStationPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  return STATION_BASES.some((b) => pathname === b || pathname.startsWith(b + '/'))
}
