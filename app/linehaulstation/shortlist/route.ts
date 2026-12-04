import { NextResponse, type NextRequest } from 'next/server'
import { BASE, SESSION_COOKIE } from '@/lib/linehaulstation/config'
import { setSessionCookie, userFromToken } from '@/lib/linehaulstation/auth'
import { getBook } from '@/lib/linehaulstation/book'
import { renderShortlist } from '@/lib/linehaulstation/shortlist'

export const dynamic = 'force-dynamic'

/**
 * The carrier shortlist: the reviewed HTML page, served only to signed-in people
 * with current terms. Middleware has already set the CSP and passed its nonce in
 * x-nonce. The person's name and their organization's notes and statuses are
 * embedded, which saves two requests per visit; the carrier data itself comes from
 * /api/carriers, which the browser can revalidate with an ETag.
 */
export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value
  const user = await userFromToken(token)
  if (!user) return NextResponse.redirect(new URL(`${BASE}/login`, req.url), 303)
  if (!user.termsCurrent) return NextResponse.redirect(new URL(`${BASE}/accept-terms`, req.url), 303)

  const nonce = req.headers.get('x-nonce')
  if (!nonce) return new NextResponse('Not available.', { status: 500 })

  const html = renderShortlist(nonce, {
    me: { name: user.name, email: user.email, org: user.orgName },
    book: { carriers: await getBook(user.orgId) },
  })
  const res = new NextResponse(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  })
  // Each visit slides the session forward (at most hourly); keep the cookie in step.
  if (user.refreshed && token) setSessionCookie(res, token)
  return res
}
