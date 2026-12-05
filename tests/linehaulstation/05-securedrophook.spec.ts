import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import {
  CRON_SECRET, SDH, adminContext, carriersText, completeInvite, createOrg, db, events, invite, pageApi, resetDb, uploadDataset,
} from './helpers'

// The second station, Secure Drop Hook at /securedrophook (Kingman, Arizona), end to
// end: the same portal as West Memphis, with its own data, page, emails and days.
// Needs CARRIERS_JSON (West Memphis, to prove it is refused here) and CARRIERS_JSON_SDH.

test.describe.configure({ mode: 'serial' })

const ORG = 'Secure Drop Hook (test)'
const person = { name: 'Pat Kingman', email: 'pat@sdh.test' }
// The two listed carriers whose web check failed, seeded as Not a fit.
const FAILS = ['2539533', '491637']
let admin: Page
let adminCtx: BrowserContext
let link = ''

const phoenixDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

test.beforeAll(async ({ browser }) => {
  await resetDb()
  adminCtx = await adminContext(browser)
  admin = await adminCtx.newPage()
})
test.afterAll(async () => adminCtx?.close())

test('signed out: pages redirect to the Secure Drop Hook sign-in, APIs return 401', async ({ request }) => {
  for (const path of ['/securedrophook', '/securedrophook/shortlist', '/securedrophook/accept-terms', '/securedrophook/anything']) {
    const r = await request.get(path, { maxRedirects: 0 })
    expect(r.status(), path).toBe(307)
    expect(r.headers()['location'], path).toMatch(/\/securedrophook\/login$/)
  }
  for (const path of ['/securedrophook/api/carriers', '/securedrophook/api/book', '/securedrophook/api/me']) {
    const r = await request.get(path)
    expect(r.status(), path).toBe(401)
    expect(r.headers()['content-security-policy'], path).toBeUndefined()
  }
  const nope = await request.get('/securedrophook/api/nope')
  expect(nope.status()).toBe(404)
  expect(await nope.json()).toEqual({ error: 'not_found' })
})

test('public pages load with the portal CSP and noindex, and robots.txt keeps crawlers out', async ({ request }) => {
  for (const path of ['/securedrophook/login', '/securedrophook/terms', '/securedrophook/privacy']) {
    const r = await request.get(path)
    expect(r.status(), path).toBe(200)
    expect(r.headers()['content-security-policy'], path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/)
    expect(r.headers()['content-security-policy'], path).toContain("frame-ancestors 'none'")
    expect(r.headers()['x-robots-tag'], path).toBe('noindex, nofollow')
  }
  const login = await (await request.get('/securedrophook/login')).text()
  expect(login).toContain('Secure Drop Hook')
  expect(login).toContain('Kingman carrier shortlist')
  expect(login).not.toContain('West Memphis')
  const terms = await (await request.get('/securedrophook/terms')).text()
  expect(terms).toContain('Secure Drop Hook portal: Terms of Use')
  expect(terms).toContain('href="/securedrophook/privacy"')
  const txt = await (await request.get('/robots.txt')).text()
  expect(txt).toContain('Disallow: /securedrophook/')
})

test('admin: the West Memphis file is refused for Secure Drop Hook, the Kingman file is stored', async () => {
  await admin.goto(SDH.admin)
  await expect(admin.getByRole('heading', { name: 'Secure Drop Hook', level: 1 })).toBeVisible()
  await admin.getByLabel('carriers.json file').setInputFiles({ name: 'carriers.json', mimeType: 'application/json', buffer: Buffer.from(carriersText()) })
  await admin.getByRole('button', { name: 'Replace the carrier data' }).click()
  await expect(admin.getByText(/should be a number|is not one of/)).toBeVisible()
  expect(await db('SELECT 1 FROM linehaulstation.dataset')).toHaveLength(0)

  await uploadDataset(admin, SDH)
  const rows = await db<{ id: number; station: string; row_count: number }>('SELECT id, station, row_count FROM linehaulstation.dataset')
  expect(rows).toEqual([{ id: 2, station: 'securedrophook', row_count: 507 }])
})

test('seeding: a Secure Drop Hook organization starts with 50 research notes and the 2 failed carriers marked Not a fit', async () => {
  const id = await createOrg(admin, ORG, SDH)
  const [org] = await db<{ station: string }>('SELECT station FROM linehaulstation.orgs WHERE id = $1', [id])
  expect(org.station).toBe('securedrophook')
  // Formatted in SQL: the column has no time zone, which the pg driver would read as this machine's local time.
  const notes = await db<{ n: number; at: string }>(
    `SELECT count(*)::int AS n, to_char(min(created_at), 'YYYY-MM-DD HH24:MI') AS at FROM linehaulstation.notes WHERE org_id = $1 AND kind = 'web'`,
    [id],
  )
  expect(notes[0].n).toBe(50)
  expect(notes[0].at).toBe('2026-11-03 12:00')
  const notFit = await db<{ dot: string }>(`SELECT dot FROM linehaulstation.statuses WHERE org_id = $1 AND status = 'not-fit' ORDER BY dot`, [id])
  expect(notFit.map((r) => r.dot).sort()).toEqual([...FAILS].sort())
})

test('invite: the email names Secure Drop Hook and links to /securedrophook', async () => {
  link = await invite(admin, ORG, person.name, person.email, SDH)
  expect(link).toMatch(/^\/securedrophook\/invite\//)
  const dir = process.env.STATION_EMAIL_LOG_DIR!
  const sent = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, m: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) }))
    .filter((x) => x.m.to === person.email)
  expect(sent.length).toBeGreaterThan(0)
  expect(sent[0].m.subject).toBe('Your Secure Drop Hook invite from Lanework')
  const html = readFileSync(`${dir}/${sent[0].f.replace(/\.json$/, '.html')}`, 'utf8')
  expect(html).toContain('Kingman carrier shortlist')
  expect(html).not.toContain('West Memphis')
})

test('the Kingman shortlist renders: its own title, five archetypes, two size groups, the I-40 zones', async ({ page }) => {
  await completeInvite(page, link, undefined, SDH)
  await expect(page.locator('.eyebrow').first()).toHaveText('Lanework Inference Engine · Secure Drop Hook')
  await expect(page.locator('#count')).toContainText('507')
  const arch = page.locator('#archRows .a-title')
  await expect(arch).toHaveText(['Vegas side', 'Day turn', 'Long day', 'Mid distance', 'Far side'])
  await expect(page.locator('#fSize option')).toHaveText(['All sizes', 'Small, 5 to 75 trucks', 'Mid, 76 to 300 trucks'])
  expect(await page.content()).not.toContain('West Memphis')

  await page.locator('tbody tr[data-idx]').first().click()
  const panel = page.locator('#panel')
  await expect(panel.getByText('Kingman and Golden Valley')).toBeVisible()
  await expect(panel.getByText('Las Vegas (not on Interstate 40)')).toBeVisible()
  await expect(panel.getByText('See all five archetypes')).toBeVisible()
})

test('notes, statuses and the CSV export work, with the Secure Drop Hook file name', async ({ page }) => {
  await page.goto('/securedrophook/login')
  await page.getByLabel('Email').fill(person.email)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/securedrophook/shortlist')

  const added = await pageApi(page, '/notes', 'POST', { dot: '2590857', text: 'Called dispatch, call back Monday.' }, SDH)
  expect(added.status).toBe(200)
  expect(added.json.entry.notes.some((n: { text: string }) => n.text === 'Called dispatch, call back Monday.')).toBe(true)
  const set = await pageApi(page, '/status', 'PUT', { dot: '2590857', status: 'to-contact' }, SDH)
  expect(set.status).toBe(200)
  expect(set.json.entry.status).toBe('to-contact')

  await page.reload()
  const download = page.waitForEvent('download')
  await page.locator('[data-export]').first().click()
  expect((await download).suggestedFilename()).toMatch(/^secure-drop-hook-notes-CONFIDENTIAL-\d{4}-\d{2}-\d{2}\.csv$/)
})

test('usage: events are recorded, and active time is counted on the Arizona calendar day', async ({ page }) => {
  await page.goto('/securedrophook/login')
  await page.getByLabel('Email').fill(person.email)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL('**/securedrophook/shortlist')
  const r = await pageApi(page, '/track', 'POST', { events: [{ event: 'carrier_open', props: { dot: '2590857' } }], activeSeconds: 90 }, SDH)
  expect(r.status).toBe(204)

  const list = await events(person.email)
  for (const e of ['invite_completed', 'terms_accepted', 'login', 'carrier_open']) expect(list).toContain(e)
  const days = await db<{ day: string }>(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS day FROM linehaulstation.daily_active d JOIN linehaulstation.users u ON u.id = d.user_id WHERE u.email = $1`,
    [person.email],
  )
  expect(days.map((d) => d.day)).toContain(phoenixDate())
  const terms = await db<{ station: string }>(
    `SELECT t.station FROM linehaulstation.terms_acceptances t JOIN linehaulstation.users u ON u.id = t.user_id WHERE u.email = $1`,
    [person.email],
  )
  expect(terms.every((t) => t.station === 'securedrophook')).toBe(true)
})

test('admin analytics for Secure Drop Hook show its organization and Arizona time', async () => {
  await admin.goto('/admin/analytics/linehaulstation?station=securedrophook&scope=all')
  await expect(admin.getByRole('heading', { name: 'Secure Drop Hook usage' })).toBeVisible()
  await expect(admin.getByText(/Arizona time/).first()).toBeVisible()
  await expect(admin.getByRole('navigation', { name: 'Whose usage' }).getByRole('link', { name: ORG })).toBeVisible()
})

test('digest: Secure Drop Hook gets its own email for yesterday', async ({ request }) => {
  await db(`UPDATE linehaulstation.events SET at = at - interval '1 day'`)
  await db(`UPDATE linehaulstation.daily_active SET day = day - 1`)
  const res = await request.get('/api/cron/linehaulstation-digest', { headers: { Authorization: `Bearer ${CRON_SECRET}` } })
  const body = await res.json()
  expect(body.digest).toBe('sent')
  const sdh = body.stations.find((s: { station: string }) => s.station === 'securedrophook')
  expect(sdh).toMatchObject({ digest: 'sent', people: 1 })
  expect(body.stations.find((s: { station: string }) => s.station === 'linehaulstation')).toMatchObject({ digest: 'no activity' })

  const dir = process.env.STATION_EMAIL_LOG_DIR!
  const subjects = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).subject as string)
  expect(subjects.some((s) => /^Secure Drop Hook activity for [A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}, \d{4}$/.test(s))).toBe(true)
})
