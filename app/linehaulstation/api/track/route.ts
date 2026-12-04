import type { NextRequest } from 'next/server'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { json, noContent, readJson, sameOrigin } from '@/lib/linehaulstation/http'
import { recordBatch, type Batch } from '@/lib/linehaulstation/track'

export const dynamic = 'force-dynamic'

/**
 * Batched usage events plus visible-tab seconds. The page sends one batch when the
 * tab is hidden or closed (sendBeacon), and otherwise at most every 5 minutes.
 * Allowed for people on outdated terms, so a final batch isn't lost.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
  const user = await requireApiUser(req, { allowOldTerms: true })
  if (user instanceof Response) return user
  const batch = await readJson<Batch>(req, 64000)
  if (!batch) return json({ error: 'invalid' }, 400)
  await recordBatch(user, batch)
  return noContent()
}
