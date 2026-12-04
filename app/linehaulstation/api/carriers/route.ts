import { NextResponse, type NextRequest } from 'next/server'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { carriersJson, datasetInfo } from '@/lib/linehaulstation/dataset'
import { json } from '@/lib/linehaulstation/http'

export const dynamic = 'force-dynamic'

/**
 * Cloudflare and Netlify rewrite ETags on compressed responses (W/ prefix, -df
 * suffix). Compare on the bare version, or the 304 would silently never happen.
 */
const bare = (tag: string) => tag.trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-df$/, '')

export async function GET(req: NextRequest) {
  const user = await requireApiUser(req)
  if (user instanceof Response) return user

  const info = await datasetInfo()
  if (!info) return json({ error: 'no_data' }, 404)

  const headers = {
    ETag: `"${info.version}"`,
    // Revalidate every time (the session is checked on each request), but a
    // matching ETag means no body: 67 KB saved per repeat visit.
    'Cache-Control': 'private, no-cache',
    'X-Robots-Tag': 'noindex, nofollow',
  }
  const inm = req.headers.get('if-none-match')
  if (inm && inm.split(',').some((t) => bare(t) === info.version)) {
    return new NextResponse(null, { status: 304, headers })
  }
  const body = await carriersJson(info.version)
  if (!body) return json({ error: 'no_data' }, 404)
  return new NextResponse(body, { headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } })
}
