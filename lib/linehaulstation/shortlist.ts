import 'server-only'
import { PAGES } from './bundled'
import type { StationKey } from './stations'

// U+2028/U+2029 are valid in JSON but end a line in older JavaScript parsers.
const LS = String.fromCharCode(0x2028)
const PS = String.fromCharCode(0x2029)

const escapeJson = (v: unknown) =>
  JSON.stringify(v).replace(/</g, '\\u003c').split(LS).join('\\u2028').split(PS).join('\\u2029')

/** The station's shortlist page with this request's nonce and the signed-in person's data filled in. */
export function renderShortlist(key: StationKey, nonce: string, boot: unknown): string {
  if (!/^[A-Za-z0-9+/=]{16,64}$/.test(nonce)) throw new Error('invalid nonce')
  return PAGES[key].replaceAll('__NONCE__', nonce).replace('__BOOT__', () => escapeJson(boot))
}
