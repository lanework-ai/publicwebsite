import 'server-only'
import { createHash } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getClientIp } from '@/lib/spam'

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
}

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(data, { status, headers: { ...PRIVATE_HEADERS, ...extra } })
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204, headers: PRIVATE_HEADERS })
}

/**
 * A 303 with a relative Location: a plain full-page navigation, so a form post
 * from a React page lands on a route handler (the shortlist) without Next trying
 * to fetch page data for it.
 */
export function seeOther(location: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { ...PRIVATE_HEADERS, Location: location } })
}

/**
 * CSRF backstop on top of SameSite=Lax: every state-changing request must carry
 * an Origin header for this host. Browsers always send Origin on POST, PATCH and
 * DELETE, including form posts and sendBeacon.
 */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return false
  let host: string
  try {
    host = new URL(origin).host
  } catch {
    return false
  }
  const expected = req.headers.get('x-forwarded-host') || req.headers.get('host')
  return !!expected && host === expected
}

/**
 * Cloudflare sits in front of Netlify, so Netlify sees Cloudflare's address.
 * CF-Connecting-IP is the visitor's, but anyone calling the *.netlify.app origin
 * directly can set it: per-IP limits are a first line only. The per-account
 * limit is the real protection against password guessing.
 */
export function clientIp(req: NextRequest): string {
  return (
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-nf-client-connection-ip')?.trim() ||
    getClientIp(req)
  )
}

export function hashIp(ip: string): string {
  const salt = process.env.RATE_LIMIT_SALT || 'lanework-dev-fallback-salt'
  return createHash('sha256').update(`${ip}:${salt}`).digest('hex')
}

/** The public origin of this request, for links in emails (works on previews too). */
export function publicOrigin(headers: Headers): string {
  const host = headers.get('x-forwarded-host') || headers.get('host') || 'lanework.ai'
  const proto = headers.get('x-forwarded-proto') || (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')
  return `${proto.split(',')[0].trim()}://${host}`
}

/** Parses a small JSON body, or returns null if it is missing, too large or invalid. */
export async function readJson<T = Record<string, unknown>>(req: NextRequest, maxChars = 20000): Promise<T | null> {
  const text = await req.text()
  if (!text || text.length > maxChars) return null
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' ? (v as T) : null
  } catch {
    return null
  }
}

export const isDot = (v: unknown): v is string => typeof v === 'string' && /^\d{1,10}$/.test(v)
export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
