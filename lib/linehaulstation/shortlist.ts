import 'server-only'
// Bundled as a string by the webpack rule in next.config.ts. `server-only` makes
// any attempt to import this into browser code a build error, and a post-build
// check (scripts/check-linehaulstation-bundle.mjs) confirms no page text reached
// a public script chunk.
import page from './shortlist.html'

// U+2028/U+2029 are valid in JSON but end a line in older JavaScript parsers.
const LS = String.fromCharCode(0x2028)
const PS = String.fromCharCode(0x2029)

const escapeJson = (v: unknown) =>
  JSON.stringify(v).replace(/</g, '\\u003c').split(LS).join('\\u2028').split(PS).join('\\u2029')

/** The shortlist page with this request's nonce and the signed-in person's data filled in. */
export function renderShortlist(nonce: string, boot: unknown): string {
  if (!/^[A-Za-z0-9+/=]{16,64}$/.test(nonce)) throw new Error('invalid nonce')
  return page.replaceAll('__NONCE__', nonce).replace('__BOOT__', () => escapeJson(boot))
}
