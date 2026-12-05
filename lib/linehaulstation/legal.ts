import 'server-only'
import { Marked } from 'marked'
import { LEGAL_SOURCES } from './bundled'
import { STATIONS, STATION_KEYS, type StationKey } from './stations'

// The Terms of Use and Privacy Notice are rendered exactly as written: no edits to
// the wording or the [bracketed] placeholders, and the DRAFT banner stays until the
// files themselves are changed. Raising `version` in either file's front-matter is
// how new terms are rolled out: everyone is asked to accept again on next sign-in.
// Each station has its own pair of documents (lib/linehaulstation/<station>/legal).

export type LegalDoc = { title: string; version: string; effective: string; html: string }

const slug = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .toLowerCase()
    .replace(/&[a-z#0-9]+;/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const markedFor = (base: string) => new Marked({
  gfm: true,
  renderer: {
    // Headings get ids so sections can be linked to.
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens)
      const id = slug(text)
      return `<h${depth} id="${id}">${text}</h${depth}>\n`
    },
    // The drafts link to each other as /terms and /privacy. On lanework.ai those are
    // public-site paths (which don't exist), so point them at the portal's own pages.
    // Only the address changes, never the wording.
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens)
      const target = href === '/terms' || href === '/privacy' ? `${base}${href}` : href
      const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : ''
      return `<a href="${target.replace(/"/g, '%22')}"${t}>${text}</a>`
    },
  },
})

function parse(md: Marked, source: string): LegalDoc {
  const m = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  const fm: Record<string, string> = {}
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
      if (kv) fm[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '')
    }
  }
  const body = m ? source.slice(m[0].length) : source
  return {
    title: fm.title || 'Document',
    version: fm.version || '0',
    effective: fm.effective || '',
    html: md.parse(body, { async: false }) as string,
  }
}

const DOCS = Object.fromEntries(
  STATION_KEYS.map((k) => {
    const md = markedFor(STATIONS[k].base)
    return [k, { TERMS: parse(md, LEGAL_SOURCES[k].terms), PRIVACY: parse(md, LEGAL_SOURCES[k].privacy) }]
  }),
) as Record<StationKey, { TERMS: LegalDoc; PRIVACY: LegalDoc }>

/** A station's Terms of Use and Privacy Notice. */
export function legalDocs(key: StationKey): { TERMS: LegalDoc; PRIVACY: LegalDoc } {
  return DOCS[key]
}

/** True when an acceptance covers the current version of both of the station's documents. */
export function isCurrent(
  key: StationKey,
  termsVersion: string | null | undefined,
  privacyVersion: string | null | undefined,
): boolean {
  const d = DOCS[key]
  return termsVersion === d.TERMS.version && privacyVersion === d.PRIVACY.version
}
