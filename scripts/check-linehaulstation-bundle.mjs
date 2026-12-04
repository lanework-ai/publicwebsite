// Post-build guard for the Linehaul Station portal: fails the build if any text from
// the private shortlist page reached a public file in .next/static (browser bundles)
// or public/. The page is meant to exist only inside server functions.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const MARKERS = [
  'How we built this shortlist',
  'Lanework Inference Engine · Linehaul #1',
  'function wireNotes(c)',
]

function* files(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else yield p
  }
}

const leaks = []
for (const dir of ['.next/static', 'public']) {
  for (const file of files(dir)) {
    if (!/\.(js|mjs|css|html|json|txt|map)$/.test(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const m of MARKERS) if (text.includes(m)) leaks.push(`${file}: "${m}"`)
  }
}

if (leaks.length) {
  console.error('✗ Linehaul Station page text found in public files:\n  ' + leaks.join('\n  '))
  process.exit(1)
}
console.log('✓ Linehaul Station: no shortlist page text in public bundles')
