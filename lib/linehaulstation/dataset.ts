import 'server-only'
import { prisma } from '@/lib/prisma'
import { sha256 } from './crypto'

// The carrier list (~356 KB raw, ~67 KB gzipped) lives in one database row and is
// never in git or under /public. Warm functions keep the serialized JSON in memory,
// keyed by version, so a page load costs one tiny version lookup rather than pulling
// the whole document from Supabase (free-tier egress is 5 GB a month).

export type Carrier = Record<string, unknown> & { dot: string; n: string; wn?: string; wc?: string }

let cache: { version: string; body: string } | null = null

export async function datasetInfo(): Promise<{ version: string; rowCount: number; uploadedAt: Date } | null> {
  const row = await prisma.stationDataset.findUnique({
    where: { id: 1 },
    select: { version: true, rowCount: true, uploadedAt: true },
  })
  return row
}

/** The dataset as a JSON string, from memory when the version hasn't changed. */
export async function carriersJson(version: string): Promise<string | null> {
  if (cache?.version === version) return cache.body
  const rows = await prisma.$queryRaw<{ body: string; version: string }[]>`
    SELECT carriers::text AS body, version FROM linehaulstation.dataset WHERE id = 1`
  if (!rows[0]) return null
  cache = { version: rows[0].version, body: rows[0].body }
  return cache.body
}

export async function carriers(): Promise<Carrier[]> {
  const info = await datasetInfo()
  if (!info) return []
  const body = await carriersJson(info.version)
  return body ? (JSON.parse(body) as Carrier[]) : []
}

// Fields every row must carry for the shortlist page to render it (see the
// appendix of the starter brief for what each one means).
const REQUIRED: Record<string, 'string' | 'number' | 'boolean'> = {
  n: 'string', dba: 'string', dot: 'string', mc: 'string', c: 'string', st: 'string', g: 'string',
  s: 'number', pp: 'number', mi: 'number', dh: 'number', ar: 'string', pu: 'number', tr: 'number',
  dr: 'number', re: 'boolean', ci: 'number', nd: 'number', w: 'number', no: 'number', e: 'number',
  so: 'number', ph: 'string', em: 'string', r: 'number', wc: 'string', wn: 'string',
}

export type Validation = { ok: true; rows: Carrier[]; version: string } | { ok: false; error: string }

/** Shape check, not a fixed count: a later dataset can have a different number of rows. */
export function validateCarriers(text: string): Validation {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' }
  }
  if (!Array.isArray(data) || data.length === 0) return { ok: false, error: 'Expected a non-empty list of carriers.' }
  if (data.length > 20000) return { ok: false, error: 'That is more than 20,000 rows, which is far more than expected.' }
  const seen = new Set<string>()
  for (let i = 0; i < data.length; i++) {
    const row = data[i] as Record<string, unknown>
    if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false, error: `Row ${i + 1} is not an object.` }
    for (const [key, type] of Object.entries(REQUIRED)) {
      if (typeof row[key] !== type) {
        return { ok: false, error: `Row ${i + 1} (${String(row.n ?? 'unnamed')}): field "${key}" should be a ${type}.` }
      }
    }
    const dot = String(row.dot)
    if (!/^\d{1,10}$/.test(dot)) return { ok: false, error: `Row ${i + 1}: USDOT number "${dot}" is not a number.` }
    if (seen.has(dot)) return { ok: false, error: `USDOT number ${dot} appears more than once.` }
    seen.add(dot)
  }
  return { ok: true, rows: data as Carrier[], version: sha256(text).slice(0, 16) }
}

export async function saveDataset(rows: Carrier[], version: string): Promise<void> {
  const json = JSON.stringify(rows)
  await prisma.stationDataset.upsert({
    where: { id: 1 },
    create: { id: 1, carriers: JSON.parse(json), version, rowCount: rows.length },
    update: { carriers: JSON.parse(json), version, rowCount: rows.length, uploadedAt: new Date() },
  })
  cache = null
}
