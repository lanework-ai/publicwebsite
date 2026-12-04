import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { STATUSES, type Status } from '@/lib/linehaulstation/config'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { getEntry } from '@/lib/linehaulstation/book'
import { isDot, json, readJson, sameOrigin } from '@/lib/linehaulstation/http'

export const dynamic = 'force-dynamic'

/** Set a carrier's review status for the organization. The last write wins. */
export async function PUT(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
  const user = await requireApiUser(req)
  if (user instanceof Response) return user

  const body = await readJson<{ dot?: unknown; status?: unknown }>(req)
  if (!body || !isDot(body.dot) || !STATUSES.includes(body.status as Status)) return json({ error: 'invalid' }, 400)
  const dot = body.dot
  const status = body.status as Status

  await prisma.stationStatus.upsert({
    where: { orgId_dot: { orgId: user.orgId, dot } },
    create: { orgId: user.orgId, dot, status, updatedBy: user.name },
    update: { status, updatedBy: user.name, updatedAt: new Date() },
  })
  return json({ dot, entry: await getEntry(user.orgId, dot) })
}
