import { NextRequest, NextResponse } from 'next/server'
import { isPublicPage, stationForPath, type StationConfig } from '@/lib/linehaulstation/stations'

/**
 * Two jobs, by path:
 *   - Station portal pages (/linehaulstation, /securedrophook; not their /api):
 *     CSP nonce, private headers and a sign-in redirect (see portal() below).
 *   - /admin/*: the Basic-Auth gate described here.
 *
 * Basic-Auth gate over /admin/*, which hosts the embedded Sanity Studio.
 *
 * Ported from the Rapid Relay app, minus its /labs preview gate: /labs was the
 * private staging area for this rebrand and Lanework is now the site itself, so
 * only the admin area still needs gating. Studio has its own Sanity login as
 * well; this is the first line of defense in front of it.
 *
 * Fail behavior:
 *   - creds set         -> enforce Basic Auth
 *   - creds unset, dev  -> allow through (local convenience)
 *   - creds unset, prod -> block (503), so the area is never accidentally public
 */
export const config = {
  matcher: [
    '/admin/:path*',
    // Station portal PAGES only. Their JSON APIs (/<station>/api/*) and the whole
    // public site never invoke middleware, which keeps edge-function requests
    // (billed by Netlify) to the portals' rare page loads. The matcher must be
    // literal, so each station in lib/linehaulstation/stations.ts is listed here.
    '/linehaulstation',
    '/linehaulstation/((?!api/).*)',
    '/securedrophook',
    '/securedrophook/((?!api/).*)',
  ],
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return mismatch === 0
}

const REALM = 'Lanework Admin'

const UNAUTHORIZED = () =>
  new NextResponse('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': `Basic realm="${REALM}", charset="UTF-8"` },
  })

export function middleware(req: NextRequest) {
  const station = stationForPath(req.nextUrl.pathname)
  if (station) return portal(req, station)
  return adminGate(req)
}

/**
 * Station portal pages: a per-request CSP nonce, private headers, and a redirect
 * to sign-in when there is no session cookie. This only checks that the station's
 * cookie exists; every page and API validates the session itself against the
 * database, for that station (lib/linehaulstation/auth.ts).
 */
function portal(req: NextRequest, s: StationConfig) {
  const { pathname } = req.nextUrl
  const signedIn = !!req.cookies.get(s.cookie)?.value

  // The bare portal address redirects here, so it costs no function call.
  if (pathname === s.base || pathname === s.base + '/') {
    return NextResponse.redirect(new URL(signedIn ? `${s.base}/shortlist` : `${s.base}/login`, req.url))
  }
  if (!signedIn && !isPublicPage(s, pathname)) {
    return NextResponse.redirect(new URL(`${s.base}/login`, req.url))
  }

  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const nonce = btoa(String.fromCharCode(...bytes))
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ')

  // Next reads the nonce from the request's CSP header and stamps it on its own
  // scripts; the shortlist route handler reads x-nonce for the page's scripts.
  const requestHeaders = new Headers(req.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('content-security-policy', csp)

  const res = NextResponse.next({ request: { headers: requestHeaders } })
  res.headers.set('Content-Security-Policy', csp)
  res.headers.set('X-Robots-Tag', 'noindex, nofollow')
  res.headers.set('Cache-Control', 'private, no-store')
  return res
}

function adminGate(req: NextRequest) {
  const user = process.env.ADMIN_USER
  const pass = process.env.ADMIN_PASSWORD

  if (!user || !pass) {
    if (process.env.NODE_ENV === 'production') {
      return new NextResponse('This area is not configured. Set ADMIN_USER and ADMIN_PASSWORD.', {
        status: 503,
      })
    }
    return NextResponse.next() // local dev convenience
  }

  const auth = req.headers.get('authorization')
  if (auth) {
    const [scheme, encoded] = auth.split(' ')
    if (scheme === 'Basic' && encoded) {
      let decoded = ''
      try {
        decoded = atob(encoded)
      } catch {
        return UNAUTHORIZED()
      }
      const idx = decoded.indexOf(':')
      const u = decoded.slice(0, idx)
      const p = decoded.slice(idx + 1)
      if (safeEqual(u, user) && safeEqual(p, pass)) {
        return NextResponse.next()
      }
    }
  }

  return UNAUTHORIZED()
}
