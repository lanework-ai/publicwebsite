import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { MAX_NOTE_CHARS } from '@/lib/linehaulstation/config'
import { requireApiUser } from '@/lib/linehaulstation/auth'
import { getEntry } from '@/lib/linehaulstation/book'
import { isUuid, json, readJson, sameOrigin } from '@/lib/linehaulstation/http'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

/** Anyone in the organization can edit or delete any of its notes, including research notes, as the page always allowed. */
async function findNote(req: NextRequest, ctx: Ctx) {
  if (!sameOrigin(req)) return json({ error: 'origin' }, 403)
  const user = await requireApiUser(req)
  if (user instanceof Response) return user
  const { id } = await ctx.params
  if (!isUuid(id)) return json({ error: 'not_found' }, 404)
  const note = await prisma.stationNote.findFirst({ where: { id, orgId: user.orgId, deletedAt: null } })
  if (!note) return json({ error: 'not_found' }, 404)
  return { user, note }
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const found = await findNote(req, ctx)
  if (found instanceof Response) return found
  const body = await readJson<{ text?: unknown }>(req)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text || text.length > MAX_NOTE_CHARS) return json({ error: 'invalid' }, 400)

  // Last edit wins; the note records who made it.
  await prisma.stationNote.update({
    where: { id: found.note.id },
    data: { text, edited: true, editedBy: found.user.name, updatedAt: new Date() },
  })
  return json({ dot: found.note.dot, entry: await getEntry(found.user.orgId, found.note.dot) })
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const found = await findNote(req, ctx)
  if (found instanceof Response) return found
  // Soft delete, so a mistaken delete can be recovered from the database.
  await prisma.stationNote.update({
    where: { id: found.note.id },
    data: { deletedAt: new Date(), editedBy: found.user.name, updatedAt: new Date() },
  })
  return json({ dot: found.note.dot, entry: await getEntry(found.user.orgId, found.note.dot) })
}
