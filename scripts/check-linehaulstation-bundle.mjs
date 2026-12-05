// Post-build guard for the station portals (/linehaulstation, /securedrophook):
// fails the build if any text from a private shortlist page reached a public file in
// .next/static (browser bundles) or public/. The pages are meant to exist only
// inside server functions.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// Each marker names the file it must appear in, so a marker that stops matching
// its source (after a copy edit) fails loudly instead of silently guarding nothing.
const MARKERS = [
  ['How we built this shortlist', 'lib/linehaulstation/shortlist.html'],
  ['Lanework Inference Engine · Linehaul #1', 'lib/linehaulstation/shortlist.html'],
  ['function wireNotes(c)', 'lib/linehaulstation/shortlist.html'],
  ['Lanework Inference Engine · Secure Drop Hook', 'lib/linehaulstation/securedrophook/shortlist.html'],
  ['Barstow, California to Shamrock, Texas', 'lib/linehaulstation/securedrophook/shortlist.html'],
  ['function wireNotes(c)', 'lib/linehaulstation/securedrophook/shortlist.html'],
]

const stale = MARKERS.filter(([m, src]) => !existsSync(src) || !readFileSync(src, 'utf8').includes(m))
if (stale.length) {
  console.error('✗ Station portal bundle check is out of date. These markers no longer appear in their pages:\n  ' +
    stale.map(([m, src]) => `"${m}" in ${src}`).join('\n  '))
  process.exit(1)
}

function* files(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else yield p
  }
}

const leaks = []
const markers = [...new Set(MARKERS.map(([m]) => m))]
for (const dir of ['.next/static', 'public']) {
  for (const file of files(dir)) {
    if (!/\.(js|mjs|css|html|json|txt|map)$/.test(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const m of markers) if (text.includes(m)) leaks.push(`${file}: "${m}"`)
  }
}

if (leaks.length) {
  console.error('✗ Station portal page text found in public files:\n  ' + leaks.join('\n  '))
  process.exit(1)
}
console.log('✓ Station portals: no shortlist page text in public bundles')
