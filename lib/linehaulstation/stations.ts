// The station portals. One codebase serves each station at its own address, with
// its own session cookie, carrier data, page and legal drafts. People, notes and
// usage are kept apart through the organization: every organization belongs to
// exactly one station (linehaulstation.orgs.station).
//
// Safe to import from middleware (edge runtime): no Node APIs, no database, no
// page text. Station copy here is short labels only; the shortlist pages live in
// assets.ts, which is server-only.

import { STATION_BASES } from './paths'

export const STATION_KEYS = ['linehaulstation', 'securedrophook'] as const
export type StationKey = (typeof STATION_KEYS)[number]

export type StationConfig = {
  key: StationKey
  /** URL path of the portal, e.g. '/linehaulstation'. */
  base: string
  api: string
  /** Session cookie name. Path-scoped to `base`, so it is never sent to the other station. */
  cookie: string
  /** What people sign in to: "Linehaul Station". */
  name: string
  /** The shortlist's title, e.g. "West Memphis carrier shortlist". */
  shortlist: string
  /** One-line description under the title on the sign-in page. */
  loginSub: string
  /** Day boundaries for usage and the digest. */
  timeZone: string
  tzLabel: string
  /** Primary key of this station's row in linehaulstation.dataset. */
  datasetId: number
  dataset: {
    /** Allowed values of each row's `g` (fleet size group). */
    groups: string[]
    /** Per-station numeric fields every row must carry (the corridor counts). */
    numberFields: string[]
  }
  /** When the Lanework web check ran; research notes are dated with it. */
  webCheckAt: string
  /** Archetype code to name, for analytics labels. */
  archLabels: Record<string, string>
}

const COMMON_DAY = { timeZone: 'America/Chicago', tzLabel: 'Chicago' }

export const STATIONS: Record<StationKey, StationConfig> = {
  linehaulstation: {
    key: 'linehaulstation',
    base: '/linehaulstation',
    api: '/linehaulstation/api',
    cookie: 'lw_station',
    name: 'Linehaul Station',
    shortlist: 'West Memphis carrier shortlist',
    loginSub:
      'The carriers most likely to pass through the station at Interstates 40 and 55, with Lanework’s research notes, and a shared place for your team to keep notes and review statuses.',
    ...COMMON_DAY,
    datasetId: 1,
    dataset: {
      groups: ['Small (5–75)', 'Mid (76–300)', 'Large (301–750)'],
      numberFields: ['nd', 'w', 'no', 'e', 'so'],
    },
    webCheckAt: '2026-11-01T12:00:00Z',
    archLabels: { L: 'Metro', S: 'Shuttle', A: 'Day turn', A2: 'Long day', D: 'Sleeper', C: 'Multi-day', B: 'Far side' },
  },
  securedrophook: {
    key: 'securedrophook',
    base: '/securedrophook',
    api: '/securedrophook/api',
    cookie: 'lw_sdh',
    name: 'Secure Drop Hook',
    shortlist: 'Kingman carrier shortlist',
    loginSub:
      'The carriers most likely to pass the Kingman drop-and-hook yard on Interstate 40, with Lanework’s research notes, and a shared place for your team to keep notes and review statuses.',
    timeZone: 'America/Phoenix',
    tzLabel: 'Arizona',
    datasetId: 2,
    dataset: {
      groups: ['Small (5–75)', 'Mid (76–300)'],
      numberFields: ['zb', 'zw', 'zk', 'ze', 'zn', 'zt', 'lv'],
    },
    webCheckAt: '2026-11-03T12:00:00Z',
    archLabels: { V: 'Vegas side', A: 'Day turn', A2: 'Long day', C: 'Mid distance', B: 'Far side' },
  },
}

export const STATION_LIST: StationConfig[] = STATION_KEYS.map((k) => STATIONS[k])

// The public-site list in paths.ts must match the registry.
if (STATION_BASES.join() !== STATION_LIST.map((s) => s.base).join()) {
  throw new Error('lib/linehaulstation/paths.ts STATION_BASES is out of step with stations.ts')
}

export function isStationKey(v: unknown): v is StationKey {
  return typeof v === 'string' && (STATION_KEYS as readonly string[]).includes(v)
}

/** For admin query strings: an unknown or missing value means West Memphis, the original station. */
export function stationFromParam(v: unknown): StationConfig {
  const one = Array.isArray(v) ? v[0] : v
  return isStationKey(one) ? STATIONS[one] : STATIONS.linehaulstation
}

export function stationForPath(pathname: string): StationConfig | null {
  return STATION_LIST.find((s) => pathname === s.base || pathname.startsWith(s.base + '/')) ?? null
}

/** Pages that work without a session. Everything else under the station needs one. */
const PUBLIC_PAGES = ['/login', '/invite', '/terms', '/privacy']

export function isPublicPage(s: StationConfig, pathname: string): boolean {
  return PUBLIC_PAGES.some((p) => pathname === s.base + p || pathname.startsWith(s.base + p + '/'))
}
