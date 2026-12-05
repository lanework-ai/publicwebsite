#!/usr/bin/env node
/**
 * Render every Lanework email to HTML so they can be reviewed in a browser without
 * sending anything: the drip sequence, the gated download, the newsletter welcome, the
 * blog broadcast, the contact-form notification, and the Linehaul Station portal's
 * invite, sign-in alert and daily digest. Bundles
 * lib/labs-email.ts with esbuild and calls the real renderLaneworkDrip() and
 * contactNotificationHtml(), so what you see here is exactly what Resend would deliver.
 *
 * Resend and Prisma are stubbed at bundle time: rendering touches neither, and this
 * script never opens a database connection or an API call.
 *
 * Usage:
 *   node scripts/preview-drip-emails.mjs [outDir]     # default: .drip-preview
 */
import { build } from 'esbuild'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(process.argv[2] || join(projectRoot, '.drip-preview'))
const tmp = mkdtempSync(join(tmpdir(), 'drip-preview-'))

// Papers to render. Add a slug here when a new paper gets its own copy entry.
const CASES = [
  { label: 'White paper #1', slug: 'driver-retention-is-a-data-problem', title: 'Driver Retention Is a Data Problem' },
  { label: 'White paper #2', slug: 'one-in-six-miles-earns-zero', title: 'One in Six Miles Earns $0' },
  { label: 'Unmapped slug (generic fallback)', slug: 'some-future-paper', title: 'Some Future Paper' },
]

const RECIPIENT = { to: 'preview@example.com', name: 'jordan reyes' }

// Contact notification cases. `message` is shaped the way app/connect/page.tsx sends it,
// `Intent: <label>\n\n<message or (no message)>`, after the API route trims it.
const CONTACT_BASE = { name: 'Henry Hansen', email: 'info@example.com', company: 'Example Freight Co' }
const CONTACT_CASES = [
  {
    label: 'Full inquiry, multi-line message and long URL',
    file: 'contact-full.html',
    contact: {
      ...CONTACT_BASE,
      intent: 'Carrier partnership',
      fleetSize: '51-200',
      lengthOfHaul: '500+ miles',
      message:
        'Intent: Carrier partnership\n\nHundreds of trucks are stuck in Kingman every night.\nWe would like to partner with you.\n\nhttps://example.com/a/very/long/path/that/should/wrap/instead/of/stretching/the/card/on/mobile?with=query&and=more',
    },
  },
  {
    label: 'No message',
    file: 'contact-no-message.html',
    contact: { ...CONTACT_BASE, intent: 'Join the team', message: 'Intent: Join the team\n\n(no message)' },
  },
  {
    label: 'Whitespace-only message (route trims it to just the prefix)',
    file: 'contact-whitespace.html',
    contact: { ...CONTACT_BASE, intent: 'Join the team', message: 'Intent: Join the team' },
  },
  {
    label: 'Message starting with unrelated "Intent:" text (kept as sent)',
    file: 'contact-unmatched-prefix.html',
    contact: { ...CONTACT_BASE, intent: 'Join the team', message: 'Intent: to discuss a pilot next quarter.' },
  },
]

try {
  // Stub the two module-load side effects so the bundle is pure rendering.
  writeFileSync(join(tmp, 'prisma-stub.js'), 'export const prisma = {}\nexport default { prisma }\n')
  writeFileSync(
    join(tmp, 'resend-stub.js'),
    'export class Resend { constructor() { this.emails = { send: async () => ({}) }; this.batch = { send: async () => ({}) } } }\n'
  )

  const bundlePath = join(tmp, 'labs-email.mjs')
  await build({
    entryPoints: [join(projectRoot, 'lib', 'labs-email.ts')],
    outfile: bundlePath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    tsconfig: join(projectRoot, 'tsconfig.json'),
    logLevel: 'warning',
    alias: {
      '@/lib/prisma': join(tmp, 'prisma-stub.js'),
      resend: join(tmp, 'resend-stub.js'),
    },
  })

  // Point the email logo at this repo's public/ folder, so previews show it before deploy.
  process.env.EMAIL_ASSET_ROOT = pathToFileURL(join(projectRoot, 'public')).href
  const {
    renderLaneworkDrip, contactNotificationHtml, gatedDownloadHtml, welcomeHtml, blogBroadcastHtml,
    renderStationInvite, renderStationSigninAlert, renderStationDigest,
  } = await import(pathToFileURL(bundlePath).href)

  mkdirSync(outDir, { recursive: true })
  const index = []

  for (const testCase of CASES) {
    for (const step of [1, 2, 3]) {
      const { subject, html } = renderLaneworkDrip(step, {
        ...RECIPIENT,
        contentTitle: testCase.title,
        contentSlug: testCase.slug,
      })
      const file = `${testCase.slug}-step${step}.html`
      writeFileSync(join(outDir, file), html, 'utf8')
      index.push({ label: testCase.label, slug: testCase.slug, step, subject, file })
      console.log(`step ${step}  ${testCase.slug.padEnd(34)}  ${subject}`)
    }
  }

  for (const c of CONTACT_CASES) {
    writeFileSync(join(outDir, c.file), contactNotificationHtml(c.contact), 'utf8')
    console.log(`contact  ${c.file}`)
  }
  const contactRows = CONTACT_CASES.map((c) => `<tr><td>${c.label}</td><td><a href="./${c.file}">open</a></td></tr>`).join('\n')

  // The station words in portal emails, as lib/linehaulstation/stations.ts sets them.
  const WM = { name: 'Linehaul Station', shortlist: 'West Memphis carrier shortlist', tzLabel: 'Chicago' }
  const SDH = { name: 'Secure Drop Hook', shortlist: 'Kingman carrier shortlist', tzLabel: 'Arizona' }
  const OTHER = [
    ['Gated download', 'gated-download.html', gatedDownloadHtml({ name: 'jordan reyes', contentTitle: 'Driver Retention Is a Data Problem', contentTypeLabel: 'white paper', downloadUrl: 'https://lanework.ai/api/gated-content/download?token=example', resourceUrl: 'https://lanework.ai/research/driver-retention-is-a-data-problem' })],
    ['Newsletter welcome', 'newsletter-welcome.html', welcomeHtml('preview@example.com')],
    ['Blog broadcast', 'blog-broadcast.html', blogBroadcastHtml({ title: 'One in Six Miles Earns $0', excerpt: 'Empty miles are the quiet tax on every carrier. We measured how many there are on the I-40 and I-55 corridors.', slug: 'one-in-six-miles-earns-zero', readTime: '6 min read', categories: ['Research'], recipientEmail: 'preview@example.com' })],
    ['Linehaul Station invite', 'station-invite.html', renderStationInvite({ station: WM, name: 'Jeff Example', orgName: 'Linehaul Station #1 - West Memphis', link: 'https://lanework.ai/linehaulstation/invite/EXAMPLE-TOKEN', expiresDays: 7 }).html],
    ['Linehaul Station sign-in alert', 'station-signin-alert.html', renderStationSigninAlert({ station: WM, name: 'Jeff Example', orgName: 'Linehaul Station #1 - West Memphis', email: 'jeff@example.com', when: 'Dec 9, 2026, 8:14 AM' }).html],
    ['Linehaul Station daily digest', 'station-digest.html', renderStationDigest({ station: WM, day: 'Tuesday, December 8, 2026', adminUrl: 'https://lanework.ai/admin/linehaulstation', people: [{ name: 'Jeff Example', orgName: 'Linehaul Station #1 - West Memphis', activeMinutes: 42, carriersOpened: 17, notesAdded: 5, statusChanges: 8, exports: 1 }] }).html],
    ['Secure Drop Hook invite', 'sdh-invite.html', renderStationInvite({ station: SDH, name: 'Pat Example', orgName: 'Secure Drop Hook', link: 'https://lanework.ai/securedrophook/invite/EXAMPLE-TOKEN', expiresDays: 7 }).html],
    ['Secure Drop Hook sign-in alert', 'sdh-signin-alert.html', renderStationSigninAlert({ station: SDH, name: 'Pat Example', orgName: 'Secure Drop Hook', email: 'pat@example.com', when: 'Dec 9, 2026, 7:14 AM' }).html],
    ['Secure Drop Hook daily digest', 'sdh-digest.html', renderStationDigest({ station: SDH, day: 'Tuesday, December 8, 2026', adminUrl: 'https://lanework.ai/admin/linehaulstation?station=securedrophook', people: [{ name: 'Pat Example', orgName: 'Secure Drop Hook', activeMinutes: 18, carriersOpened: 9, notesAdded: 2, statusChanges: 4, exports: 0 }] }).html],
  ]
  for (const [, file, html] of OTHER) {
    writeFileSync(join(outDir, file), html, 'utf8')
    console.log(`other    ${file}`)
  }
  const otherRows = OTHER.map(([label, file]) => `<tr><td>${label}</td><td><a href="./${file}">open</a></td></tr>`).join('\n')

  const rows = index
    .map(
      (r) =>
        `<tr><td>${r.label}</td><td>Day ${{ 1: 2, 2: 5, 3: 12 }[r.step]}</td><td><code>${r.subject}</code></td><td><a href="./${r.file}">open</a></td></tr>`
    )
    .join('\n')
  writeFileSync(
    join(outDir, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>Drip preview</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:32px;max-width:900px}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e5e7eb;padding:8px 10px;text-align:left}
code{background:#f4f4f5;padding:2px 5px;border-radius:4px}</style>
<h1>Lanework drip preview</h1>
<p>Rendered from <code>lib/labs-email.ts</code>. Nothing was sent.</p>
<table><tr><th>Paper</th><th>Send</th><th>Subject</th><th></th></tr>
${rows}
</table>
<h2>Other emails</h2>
<table><tr><th>Email</th><th></th></tr>
${otherRows}
</table>
<h2>Contact notification</h2>
<table><tr><th>Case</th><th></th></tr>
${contactRows}
</table>`,
    'utf8'
  )

  console.log(`\nWrote ${index.length + CONTACT_CASES.length + OTHER.length} emails to ${outDir}`)
  console.log(`Open ${join(outDir, 'index.html')}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
