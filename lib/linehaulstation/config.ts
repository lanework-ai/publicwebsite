// Shared constants for the Linehaul Station portal. Safe to import from middleware
// (edge runtime): no Node APIs, no database.

export const BASE = '/linehaulstation'
export const API = `${BASE}/api`

/** Session cookie. Path-scoped so it is never sent to the public site. */
export const SESSION_COOKIE = 'lw_station'
export const SESSION_DAYS = 30
/** Sliding expiry is pushed forward at most this often, to save database writes. */
export const SESSION_REFRESH_MS = 60 * 60 * 1000

export const INVITE_DAYS = 7

/** Sign-in throttling, per 15 minutes. The per-account limit is the real control. */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000
export const MAX_FAILS_PER_IP = 10
export const MAX_FAILS_PER_ACCOUNT = 5

export const MIN_PASSWORD_LENGTH = 10

export const STATUSES = ['none', 'to-contact', 'contacted', 'not-fit'] as const
export type Status = (typeof STATUSES)[number]

export const SUPPORT_EMAIL = 'research@lanework.ai'
export const TIME_ZONE = 'America/Chicago'

/** Pages that work without a session. Everything else under BASE needs one. */
export const PUBLIC_PAGES = ['/login', '/invite', '/terms', '/privacy'].map((p) => BASE + p)

export function isPublicPage(pathname: string): boolean {
  return PUBLIC_PAGES.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

/**
 * Session cookies are Secure in production. Local end-to-end runs of the
 * production build over plain http set STATION_INSECURE_COOKIE=1.
 */
export function cookieSecure(): boolean {
  return process.env.NODE_ENV === 'production' && process.env.STATION_INSECURE_COOKIE !== '1'
}

export const MAX_NOTE_CHARS = 5000

/**
 * Usage analytics count anyone with an address at this domain as "Lanework",
 * whichever organization they sit in, so our own use never inflates a client's numbers.
 */
export const STAFF_EMAIL_DOMAIN = 'lanework.ai'
