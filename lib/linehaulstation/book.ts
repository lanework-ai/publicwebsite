import 'server-only'
import { prisma } from '@/lib/prisma'
import type { Status } from './config'
import { carriers } from './dataset'
import type { StationConfig } from './stations'

// The "book" is an organization's shared notes and statuses, in the exact shapes
// the shortlist page already uses:
//   note:  { id, text, by, at, kind: 'web' | 'reviewer', edited, editedBy, updatedAt }
//   entry: { status, statusBy, statusAt, notes }
// A carrier with no row is { status: 'none', notes: [] }.

export type PageNote = {
  id: string
  text: string
  by: string
  at: string
  kind: 'web' | 'reviewer'
  edited: boolean
  editedBy: string | null
  updatedAt: string
}
export type Entry = { status: Status; statusBy: string | null; statusAt: string | null; notes: PageNote[] }

type NoteRow = {
  id: string
  dot: string
  text: string
  byName: string
  kind: string
  createdAt: Date
  edited: boolean
  editedBy: string | null
  updatedAt: Date
}

const toPageNote = (n: NoteRow): PageNote => ({
  id: n.id,
  text: n.text,
  by: n.byName,
  at: n.createdAt.toISOString(),
  kind: n.kind === 'web' ? 'web' : 'reviewer',
  edited: n.edited,
  editedBy: n.editedBy,
  updatedAt: n.updatedAt.toISOString(),
})

const NOTE_SELECT = {
  id: true, dot: true, text: true, byName: true, kind: true, createdAt: true, edited: true, editedBy: true, updatedAt: true,
} as const

export async function getBook(orgId: string): Promise<Record<string, Entry>> {
  const [notes, statuses] = await Promise.all([
    prisma.stationNote.findMany({
      where: { orgId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: NOTE_SELECT,
    }),
    prisma.stationStatus.findMany({ where: { orgId } }),
  ])
  const book: Record<string, Entry> = {}
  const get = (dot: string) => (book[dot] ??= { status: 'none', statusBy: null, statusAt: null, notes: [] })
  for (const s of statuses) {
    const e = get(s.dot)
    e.status = s.status as Status
    e.statusBy = s.updatedBy
    e.statusAt = s.updatedAt.toISOString()
  }
  for (const n of notes) get(n.dot).notes.push(toPageNote(n))
  return book
}

export async function getEntry(orgId: string, dot: string): Promise<Entry> {
  const [notes, status] = await Promise.all([
    prisma.stationNote.findMany({ where: { orgId, dot, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: NOTE_SELECT }),
    prisma.stationStatus.findUnique({ where: { orgId_dot: { orgId, dot } } }),
  ])
  return {
    status: (status?.status as Status) || 'none',
    statusBy: status?.updatedBy ?? null,
    statusAt: status?.updatedAt.toISOString() ?? null,
    notes: notes.map(toPageNote),
  }
}

/**
 * Create an organization at a station with its starting book, in one transaction:
 *  - a "Lanework web check" research note for each carrier with a `wn`
 *  - status not-fit for each carrier whose web check failed (`wc === "fail"`)
 * Every other carrier has no rows, which the page already reads as "Not reviewed".
 */
export async function createSeededOrg(s: StationConfig, name: string): Promise<{ id: string; notes: number; notFit: number }> {
  const rows = await carriers(s.key)
  if (!rows.length) throw new Error('Upload the carrier data before creating an organization.')
  // When the Lanework web check ran; research notes show as "November 2026".
  const WEB_CHECK_DATE = new Date(s.webCheckAt)
  const research = rows.filter((c) => typeof c.wn === 'string' && c.wn.trim())
  const failed = rows.filter((c) => c.wc === 'fail')
  return prisma.$transaction(async (tx) => {
    const org = await tx.stationOrg.create({ data: { name, station: s.key } })
    if (research.length) {
      await tx.stationNote.createMany({
        data: research.map((c) => ({
          orgId: org.id,
          dot: String(c.dot),
          text: String(c.wn).trim(),
          byName: 'Lanework web check',
          kind: 'web',
          createdAt: WEB_CHECK_DATE,
          updatedAt: WEB_CHECK_DATE,
        })),
      })
    }
    if (failed.length) {
      await tx.stationStatus.createMany({
        data: failed.map((c) => ({ orgId: org.id, dot: String(c.dot), status: 'not-fit', updatedBy: 'Lanework web check', updatedAt: WEB_CHECK_DATE })),
      })
    }
    return { id: org.id, notes: research.length, notFit: failed.length }
  })
}
