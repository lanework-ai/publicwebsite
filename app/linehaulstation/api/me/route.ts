import type { NextRequest } from 'next/server'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { json } from '@/lib/linehaulstation/http'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const user = await requireApiUser(req, { allowOldTerms: true })
  if (user instanceof Response) return user
  return json({ name: user.name, email: user.email, org: user.orgName, termsCurrent: user.termsCurrent })
}
