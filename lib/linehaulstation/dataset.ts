import 'server-only'
import { prisma } from '@/lib/prisma'
import { sha256 } from './crypto'
import type { StationConfig, StationKey } from './stations'

// Each station's carrier list (~356 KB raw, ~67 KB gzipped) lives in one database
// row (linehaulstation.dataset, one row per station) and is never in git or under /public. Warm functions keep the serialized JSON in memory,
// keyed by version, so a page load costs one tiny version lookup rather than pulling
// the whole document from Supabase (free-tier egress is 5 GB a month).

export type Carrier = Record<string, unknown> & { dot: string; n: string; wn?: string; wc?: string }

const cache = new Map<StationKey, { version: string; body: string }>()

export async function datasetInfo(key: StationKey): Promise<{ version: string; rowCount: number; uploadedAt: Date } | null> {
  const row = await prisma.stationDataset.findUnique({
    where: { station: key },
    select: { version: true, rowCount: true, uploadedAt: true },
  })
  return row
}

/** The station's dataset as a JSON string, from memory when the version hasn't changed. */
export async function carriersJson(key: StationKey, version: string): Promise<string | null> {
  const hit = cache.get(key)
  if (hit?.version === version) return hit.body
  const rows = await prisma.$queryRaw<{ body: string; version: string }[]>`
    SELECT carriers::text AS body, version FROM linehaulstation.dataset WHERE station = ${key}`
  if (!rows[0]) return null
  cache.set(key, { version: rows[0].version, body: rows[0].body })
  return rows[0].body
}

export async function carriers(key: StationKey): Promise<Carrier[]> {
  const info = await datasetInfo(key)
  if (!info) return []
  const body = await carriersJson(key, info.version)
  return body ? (JSON.parse(body) as Carrier[]) : []
}

// Fields every row must carry for the shortlist page to render it (see the
// appendix of the starter brief for what each one means). Each station adds its
// own corridor counts (stations.ts `dataset.numberFields`), so a file built for one
// station fails validation at the other.
const COMMON: Record<string, 'string' | 'number' | 'boolean'> = {
  n: 'string', dba: 'string', dot: 'string', mc: 'string', c: 'string', st: 'string', g: 'string',
  s: 'number', pp: 'number', mi: 'number', dh: 'number', ar: 'string', pu: 'number', tr: 'number',
  dr: 'number', re: 'boolean', ci: 'number', ph: 'string', em: 'string', r: 'number', wc: 'string', wn: 'string',
}

const required = (s: StationConfig): Record<string, 'string' | 'number' | 'boolean'> => ({
  ...COMMON,
  ...Object.fromEntries(s.dataset.numberFields.map((f) => [f, 'number' as const])),
})

export type Validation = { ok: true; rows: Carrier[]; version: string } | { ok: false; error: string }

/** Shape check, not a fixed count: a later dataset can have a different number of rows. */
export function validateCarriers(s: StationConfig, text: string): Validation {
  const REQUIRED = required(s)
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
    if (!s.dataset.groups.includes(row.g as string)) {
      return { ok: false, error: `Row ${i + 1} (${String(row.n ?? 'unnamed')}): fleet size group "${String(row.g)}" is not one of ${s.dataset.groups.join(', ')}. Is this file for ${s.name}?` }
    }
    const dot = String(row.dot)
    if (!/^\d{1,10}$/.test(dot)) return { ok: false, error: `Row ${i + 1}: USDOT number "${dot}" is not a number.` }
    if (seen.has(dot)) return { ok: false, error: `USDOT number ${dot} appears more than once.` }
    seen.add(dot)
  }
  return { ok: true, rows: data as Carrier[], version: sha256(text).slice(0, 16) }
}

export async function saveDataset(s: StationConfig, rows: Carrier[], version: string): Promise<void> {
  const json = JSON.stringify(rows)
  await prisma.stationDataset.upsert({
    where: { station: s.key },
    create: { id: s.datasetId, station: s.key, carriers: JSON.parse(json), version, rowCount: rows.length },
    update: { carriers: JSON.parse(json), version, rowCount: rows.length, uploadedAt: new Date() },
  })
  cache.delete(s.key)
}
