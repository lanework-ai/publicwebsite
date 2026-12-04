import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { MAX_NOTE_CHARS } from '@/lib/linehaulstation/config'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { getEntry } from '@/lib/linehaulstation/book'
import { isDot, json, readJson, sameOrigin } from '@/lib/linehaulstation/http'

export const dynamic = 'force-dynamic'

/** Add a note, signed with the signed-in person's name. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
  const user = await requireApiUser(req)
  if (user instanceof Response) return user

  const body = await readJson<{ dot?: unknown; text?: unknown }>(req)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!body || !isDot(body.dot) || !text || text.length > MAX_NOTE_CHARS) return json({ error: 'invalid' }, 400)

  await prisma.stationNote.create({
    data: { orgId: user.orgId, dot: body.dot, text, byName: user.name, byUserId: user.id, kind: 'reviewer' },
  })
  return json({ dot: body.dot, entry: await getEntry(user.orgId, body.dot) })
}
