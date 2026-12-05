import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  BASE_URL, CRON_SECRET, PASSWORD, adminContext, completeInvite, createOrg, db, events, invite, pageApi, resetDb, signIn, uploadDataset,
} from './helpers'

// One story, in order: Lanework sets up two client organizations, people accept
// their invites, and notes stay shared within an organization and private to it.

test.describe.configure({ mode: 'serial' })

const A = 'Acme Freight (test)'
const B = 'Other Co (test)'
let admin: Page
let adminCtx: BrowserContext
const people = {
  a1: { name: 'Ann Able', email: 'ann@acme.test' },
  a2: { name: 'Bob Baker', email: 'bob@acme.test' },
  b1: { name: 'Cara Cole', email: 'cara@other.test' },
}
const links: Record<string, string> = {}

test.beforeAll(async ({ browser }) => {
  await resetDb()
  adminCtx = await adminContext(browser)
  admin = await adminCtx.newPage()
})
test.afterAll(async () => adminCtx?.close())

test('admin: an organization cannot be created before the data is uploaded', async () => {
  await admin.goto('/admin/linehaulstation')
  await admin.getByLabel('Organization name').fill('Too early')
  await admin.getByRole('button', { name: 'Create organization' }).click()
  await expect(admin.getByText('Upload the carrier data before creating an organization.')).toBeVisible()
})

test('admin: upload the carrier data and create two organizations', async () => {
  await uploadDataset(admin)
  const rows = await db<{ row_count: number }>('SELECT row_count FROM linehaulstation.dataset')
  expect(rows[0].row_count).toBe(853)
  await createOrg(admin, A)
  await createOrg(admin, B)
})

test('seeding: a new organization starts with 75 research notes and 2 carriers marked Not a fit', async () => {
  const [org] = await db<{ id: string }>('SELECT id FROM linehaulstation.orgs WHERE name = $1', [A])
  const notes = await db<{ n: string }>(`SELECT count(*)::int AS n FROM linehaulstation.notes WHERE org_id = $1 AND kind = 'web'`, [org.id])
  const notFit = await db<{ n: string }>(`SELECT count(*)::int AS n FROM linehaulstation.statuses WHERE org_id = $1 AND status = 'not-fit'`, [org.id])
  expect(Number(notes[0].n)).toBe(75)
  expect(Number(notFit[0].n)).toBe(2)
})

test('admin: invite three people; the invite email is branded and has no password', async () => {
  links.a1 = await invite(admin, A, people.a1.name, people.a1.email)
  links.a2 = await invite(admin, A, people.a2.name, people.a2.email)
  links.b1 = await invite(admin, B, people.b1.name, people.b1.email)
  const dir = process.env.STATION_EMAIL_LOG_DIR!
  const { readdirSync } = await import('node:fs')
  const invites = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, m: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) }))
    .filter((x) => x.m.to === people.a1.email)
  expect(invites.length).toBeGreaterThan(0)
  const html = readFileSync(`${dir}/${invites[0].f.replace(/\.json$/, '.html')}`, 'utf8')
  expect(invites[0].m.subject).toBe('Your Linehaul Station invite from Lanework')
  expect(invites[0].m.replyTo).toBe('research@lanework.ai')
  expect(html).toContain('LANEWORK')
  expect(html).toContain('#4f6bff')
  expect(html).toContain('Lanework invited you to the Linehaul Station portal')
  expect(html).not.toMatch(/password:\s*\S/i)
})

test('invite: the checkbox is required, and opening the link twice does not burn it', async ({ page, request }) => {
  // Two opens, like a mail scanner followed by the person.
  await page.goto(links.a1)
  await page.goto(links.a1)
  await expect(page.getByRole('heading', { name: `Welcome, ${people.a1.name}` })).toBeVisible()

  // Without the checkbox, the server refuses even if the browser check is bypassed.
  const token = links.a1.split('/').pop()!
  const r = await request.post('/linehaulstation/api/auth/invite', {
    form: { token, password: PASSWORD, confirm: PASSWORD },
    headers: { Origin: BASE_URL },
    maxRedirects: 0,
  })
  expect(r.status()).toBe(303)
  expect(r.headers()['location']).toContain('error=agree')

  await completeInvite(page, links.a1)
  await expect(page.locator('#who')).toHaveText(`Signed in as ${people.a1.name} · ${A}`)
  const acc = await db<{ terms_version: string; ip: string }>(
    `SELECT t.terms_version, t.ip FROM linehaulstation.terms_acceptances t JOIN linehaulstation.users u ON u.id = t.user_id WHERE u.email = $1`,
    [people.a1.email],
  )
  expect(acc).toHaveLength(1)
  expect(acc[0].terms_version).toBe('1.1')
})

test('invite: a used link is rejected', async ({ page }) => {
  await page.goto(links.a1)
  await expect(page.getByRole('heading', { name: 'This invite link has expired' })).toBeVisible()
})

test('invite: an expired link is rejected', async ({ page }) => {
  await db(`UPDATE linehaulstation.invites SET expires_at = now() - interval '1 minute'
            WHERE user_id = (SELECT id FROM linehaulstation.users WHERE email = $1) AND used_at IS NULL`, [people.b1.email])
  await page.goto(links.b1)
  await expect(page.getByRole('heading', { name: 'This invite link has expired' })).toBeVisible()
  // Re-sending from admin cancels the old link and issues a fresh one.
  links.b1 = await invite(admin, B, people.b1.name, people.b1.email)
})

test('sign-in: wrong password and unknown email get the same message; the account locks after 5 failures', async ({ page }) => {
  await signIn(page, people.a1.email, 'wrong password 1')
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible()
  await signIn(page, 'nobody@acme.test', 'wrong password 1')
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible()
  for (let i = 2; i <= 5; i++) await signIn(page, people.a1.email, `wrong password ${i}`)
  await signIn(page, people.a1.email, PASSWORD)
  await expect(page.getByText(/Too many attempts/)).toBeVisible()
  // Clear the lock for the rest of the run.
  await db(`DELETE FROM linehaulstation.login_attempts`)
  await signIn(page, people.a1.email, PASSWORD)
  await page.waitForURL('**/linehaulstation/shortlist')
})

test('a cross-origin write is rejected', async ({ page }) => {
  await signIn(page, people.a1.email)
  await page.waitForURL('**/shortlist')
  const r = await page.request.put('/linehaulstation/api/status', {
    data: { dot: '4253708', status: 'contacted' },
    headers: { Origin: 'https://evil.example' },
  })
  expect(r.status()).toBe(403)
})

test('the session cookie is scoped to the portal and never sent to the public site', async ({ page, context }) => {
  await signIn(page, people.a1.email)
  await page.waitForURL('**/shortlist')
  const c = (await context.cookies()).find((x) => x.name === 'lw_station')!
  expect(c.path).toBe('/linehaulstation')
  expect(c.httpOnly).toBe(true)
  expect(c.sameSite).toBe('Lax')
  const sent: string[] = []
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/' && r.headers()['cookie']?.includes('lw_station')) sent.push(r.url())
  })
  await page.goto('/')
  expect(sent).toEqual([])
})

test('shared notes: A1 adds a note and status; A2 sees them, B1 does not', async ({ browser }) => {
  const ctxA1 = await browser.newContext()
  const a1 = await ctxA1.newPage()
  await signIn(a1, people.a1.email)
  await a1.waitForURL('**/shortlist')
  await expect(a1.locator('#tbody tr[data-idx]').first()).toBeVisible()

  // Through the real UI: open the first carrier, set a status, add a note.
  await a1.locator('#tbody tr[data-idx]').first().click()
  await a1.locator('#pStatus button[data-st="to-contact"]').click()
  await expect(a1.locator('#saveToast')).toHaveText('Saved')
  await a1.locator('#pText').fill('Spoke with dispatch, interested in a trial in January.')
  await a1.getByRole('button', { name: 'Add note' }).click()
  await expect(a1.locator('#saveToast')).toHaveText('Saved')
  await expect(a1.locator('#pNotes')).toContainText('Spoke with dispatch')
  await expect(a1.locator('#pNotes')).toContainText(people.a1.name)

  const book = (await pageApi(a1, '/book')).json.carriers as Record<string, { status: string; notes: { text: string; by: string }[] }>
  const [shared] = Object.entries(book).filter(([, e]) => e.notes.some((n) => n.text.startsWith('Spoke with dispatch')))
  expect(shared[1].status).toBe('to-contact')

  // A2, same organization: sees both.
  const ctxA2 = await browser.newContext()
  const a2 = await ctxA2.newPage()
  await completeInvite(a2, links.a2)
  const bookA2 = (await pageApi(a2, '/book')).json.carriers
  expect(bookA2[shared[0]].status).toBe('to-contact')
  expect(bookA2[shared[0]].notes.map((n: { text: string }) => n.text)).toContain('Spoke with dispatch, interested in a trial in January.')

  // A2 edits A1's note: the last edit wins and shows who made it.
  const noteId = bookA2[shared[0]].notes.find((n: { text: string }) => n.text.startsWith('Spoke'))!.id
  const edited = await pageApi(a2, `/notes/${noteId}`, 'PATCH', { text: 'Spoke with dispatch: trial booked for January 12.' })
  expect(edited.status).toBe(200)
  const note = edited.json.entry.notes.find((n: { id: string }) => n.id === noteId)
  expect(note.edited).toBe(true)
  expect(note.editedBy).toBe(people.a2.name)

  // B1, another organization: sees neither, and can't touch A's note.
  const ctxB1 = await browser.newContext()
  const b1 = await ctxB1.newPage()
  await completeInvite(b1, links.b1)
  const bookB1 = (await pageApi(b1, '/book')).json.carriers
  expect(bookB1[shared[0]]?.status ?? 'none').not.toBe('to-contact')
  expect(JSON.stringify(bookB1)).not.toContain('trial booked')
  expect((await pageApi(b1, `/notes/${noteId}`, 'DELETE')).status).toBe(404)

  await Promise.all([ctxA1.close(), ctxA2.close(), ctxB1.close()])
})

test('a save that fails keeps the text and says so plainly', async ({ page }) => {
  await signIn(page, people.a1.email)
  await page.waitForURL('**/shortlist')
  await page.locator('#tbody tr[data-idx]').nth(1).click()
  await page.route('**/linehaulstation/api/notes', (r) => r.abort('internetdisconnected'))
  await page.locator('#pText').fill('This should survive a failed save.')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.locator('#saveToast')).toHaveText('Couldn’t save. Try again.')
  await expect(page.locator('#pText')).toHaveValue('This should survive a failed save.')
  await page.unroute('**/linehaulstation/api/notes')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await expect(page.locator('#pText')).toHaveValue('')
})

test('export: the CSV downloads with a BOM, the notes, and formula-safe cells', async ({ page }) => {
  await signIn(page, people.a1.email)
  await page.waitForURL('**/shortlist')
  // A carrier with no notes yet, so the formula would be the very start of its Notes cell.
  await page.selectOption('#fNotes', 'none')
  await page.locator('#tbody tr[data-idx]').first().click()
  await page.locator('#pText').fill('=HYPERLINK("http://evil.example","click")')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await page.locator('#pClose').click()

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export notes (CSV)' }).click()])
  expect(download.suggestedFilename()).toMatch(/^linehaul-station-notes-CONFIDENTIAL-\d{4}-\d{2}-\d{2}\.csv$/)
  const csv = readFileSync(await download.path(), 'utf8')
  expect(csv.charCodeAt(0)).toBe(0xfeff)
  expect(csv).toContain('"Carrier","USDOT number","Status","Notes","Authors and dates"')
  expect(csv).toContain('trial booked for January 12')
  expect(csv).toContain(`"'=HYPERLINK(`)
  expect(csv).not.toContain('"=HYPERLINK(')
})

test('the carrier data is revalidated with an ETag: a repeat load is a 304', async ({ page }) => {
  await signIn(page, people.a1.email)
  await page.waitForURL('**/shortlist')
  const first = await page.request.get('/linehaulstation/api/carriers')
  expect(first.status()).toBe(200)
  const etag = first.headers()['etag']
  expect(etag).toMatch(/^"[0-9a-f]{16}"$/)
  for (const variant of [etag, `W/${etag}`, etag.replace(/"$/, '-df"')]) {
    const again = await page.request.get('/linehaulstation/api/carriers', { headers: { 'If-None-Match': variant } })
    expect(again.status(), variant).toBe(304)
  }
})

test('every tracked event lands in the events table', async ({ page }) => {
  await signIn(page, people.a1.email)
  await page.waitForURL('**/shortlist')
  await page.selectOption('#fSize', { index: 1 })
  await page.locator('th[data-k="n"] .th').click()
  await page.locator('#tbody tr[data-idx]').first().click()
  await page.locator('#pStatus button[data-st="contacted"]').click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await page.locator('#pText').fill('Left a voicemail.')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await page.locator('#pClose').click()
  await page.locator('#zIn').click()
  await page.locator('#themeBtn').click()
  await page.locator('#review').scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: 'Export notes (CSV)' }).click()
  // Hiding the tab sends the batch with sendBeacon.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(async () => (await events(people.a1.email)).includes('export_csv'), { timeout: 10_000 }).toBe(true)
  const seen = new Set(await events(people.a1.email))
  for (const e of [
    'login', 'invite_completed', 'terms_accepted', 'page_view', 'section_view', 'carrier_open', 'filter_change', 'sort_change',
    'note_added', 'status_changed', 'export_csv', 'text_size_change', 'theme_change',
  ]) {
    expect(seen.has(e), e).toBe(true)
  }
  const active = await db<{ s: number }>(
    `SELECT coalesce(sum(seconds),0)::int AS s FROM linehaulstation.daily_active d JOIN linehaulstation.users u ON u.id = d.user_id WHERE u.email = $1`,
    [people.a1.email],
  )
  expect(active[0].s).toBeGreaterThan(0)
  // A2's edit was recorded too.
  expect(await events(people.a2.email)).toEqual(expect.arrayContaining(['login']))
})

test('terms: an outdated acceptance forces /accept-terms, and nothing else works until accepted', async ({ page }) => {
  await db(`UPDATE linehaulstation.terms_acceptances SET terms_version = '0.9'
            WHERE user_id = (SELECT id FROM linehaulstation.users WHERE email = $1)`, [people.a2.email])
  await signIn(page, people.a2.email)
  await page.waitForURL('**/accept-terms')
  await page.goto('/linehaulstation/shortlist')
  await page.waitForURL('**/accept-terms')
  expect((await pageApi(page, '/book')).status).toBe(403)
  expect((await pageApi(page, '/carriers')).status).toBe(403)

  await page.getByRole('button', { name: 'Accept and continue' }).click()
  await expect(page.getByRole('checkbox')).toBeVisible() // browser blocks the unticked submit
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Accept and continue' }).click()
  await page.waitForURL('**/shortlist')
  const rows = await db(`SELECT 1 FROM linehaulstation.terms_acceptances t JOIN linehaulstation.users u ON u.id = t.user_id WHERE u.email = $1`, [people.a2.email])
  expect(rows).toHaveLength(2) // a new row; the old one is never overwritten
})

test('someone on old terms can still sign out', async ({ page }) => {
  await db(`UPDATE linehaulstation.terms_acceptances SET privacy_version = '0.9'
            WHERE user_id = (SELECT id FROM linehaulstation.users WHERE email = $1)`, [people.a2.email])
  await signIn(page, people.a2.email)
  await page.waitForURL('**/accept-terms')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.waitForURL('**/login?signedout=1')
  await expect(page.getByText('You have signed out.')).toBeVisible()
})

test('admin: deactivating someone signs them out at their next request', async ({ browser }) => {
  const ctx = await browser.newContext()
  const p = await ctx.newPage()
  await signIn(p, people.b1.email)
  await p.waitForURL('**/shortlist')
  await admin.goto('/admin/linehaulstation')
  const row = admin.locator('tr', { hasText: people.b1.email })
  await row.getByRole('button', { name: 'Deactivate' }).click()
  await expect(admin.locator('tr', { hasText: people.b1.email })).toContainText('deactivated')
  expect((await pageApi(p, '/book')).status).toBe(401)
  await p.goto('/linehaulstation/shortlist')
  await p.waitForURL('**/login')
  await ctx.close()
})

test('admin: activity table and organization view show the work', async () => {
  await admin.goto('/admin/linehaulstation')
  const row = admin.locator('tr', { hasText: people.a1.email })
  await expect(row).toContainText('Terms v1.1, Privacy v1.1')
  await expect(admin.locator('tr', { hasText: people.a2.email })).toContainText('Old version')
  await admin.getByRole('link', { name: A }).click()
  await expect(admin.getByText('trial booked for January 12')).toBeVisible()
  await expect(admin.getByText('To contact').first()).toBeVisible()
})

test('admin: deleting an organization returns to the overview with a confirmation', async () => {
  await admin.goto('/admin/linehaulstation')
  await admin.getByRole('link', { name: B }).click()
  await admin.getByLabel(`Type ${B} to confirm deletion`).fill('wrong name')
  await admin.getByRole('button', { name: 'Delete organization' }).click()
  await expect(admin.getByText(`Type the organization’s exact name (${B}) to delete it.`)).toBeVisible()
  await admin.getByLabel(`Type ${B} to confirm deletion`).fill(B)
  await admin.getByRole('button', { name: 'Delete organization' }).click()
  await admin.waitForURL(/\/admin\/linehaulstation\?deleted=/)
  await expect(admin.getByText(`Deleted ${B}, its people, notes and activity.`)).toBeVisible()
  expect(await db(`SELECT 1 FROM linehaulstation.orgs WHERE name = $1`, [B])).toHaveLength(0)
  expect(await db(`SELECT 1 FROM linehaulstation.users WHERE email = $1`, [people.b1.email])).toHaveLength(0)
})

test('digest: sends once for yesterday, then skips; sign-in alerts were sent', async ({ request }) => {
  // Move today's activity into yesterday (Chicago) so the digest has something to report.
  await db(`UPDATE linehaulstation.events SET at = at - interval '1 day'`)
  await db(`UPDATE linehaulstation.daily_active SET day = day - 1`)
  const unauthorized = await request.get('/api/cron/linehaulstation-digest')
  expect(unauthorized.status()).toBe(401)
  const first = await request.get('/api/cron/linehaulstation-digest', { headers: { Authorization: `Bearer ${CRON_SECRET}` } })
  const r1 = await first.json()
  expect(r1.digest).toBe('sent')
  expect(r1.people).toBeGreaterThan(0)
  const second = await request.get('/api/cron/linehaulstation-digest', { headers: { Authorization: `Bearer ${CRON_SECRET}` } })
  expect((await second.json()).digest).toBe('already ran')

  const dir = process.env.STATION_EMAIL_LOG_DIR!
  const { readdirSync } = await import('node:fs')
  const subjects = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).subject)
  expect(subjects).toContain(`${people.a1.name} at ${A} just signed in`)
  expect(subjects.some((s: string) => /^Linehaul Station activity for [A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}, \d{4}$/.test(s))).toBe(true)
})
