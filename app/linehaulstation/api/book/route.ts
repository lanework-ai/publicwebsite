import type { NextRequest } from 'next/server'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { getBook } from '@/lib/linehaulstation/book'
import { json } from '@/lib/linehaulstation/http'

export const dynamic = 'force-dynamic'

/** The organization's shared notes and statuses. Re-fetched when the tab regains focus. */
export async function GET(req: NextRequest) {
  const user = await requireApiUser(req)
  if (user instanceof Response) return user
  return json({ carriers: await getBook(user.orgId), at: new Date().toISOString() })
}
