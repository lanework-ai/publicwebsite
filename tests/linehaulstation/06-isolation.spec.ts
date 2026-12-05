import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import {
  BASE_URL, PASSWORD, SDH, WM, adminContext, completeInvite, createOrg, db, invite, pageApi, resetDb, signIn, uploadDataset, type St,
} from './helpers'

// The two stations share one codebase and one database but nothing else: people,
// sessions, invites, notes, carrier data and analytics stay with their own station.

test.describe.configure({ mode: 'serial' })

const W_ORG = 'West Memphis client (test)'
const K_ORG = 'Kingman client (test)'
const w1 = { name: 'Wes West', email: 'wes@west.test' }
const w2 = { name: 'Wendy West', email: 'wendy@west.test' }
const k1 = { name: 'Kim King', email: 'kim@king.test' }
const WM_DOT = '4253708'
const K_DOT = '2590857'
let admin: Page
let adminCtx: BrowserContext
let w2Link = ''

async function signedIn(browser: Browser, who: { email: string }, st: St): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, who.email, PASSWORD, st)
  await page.waitForURL(`**${st.base}/shortlist`)
  return { ctx, page }
}

test.beforeAll(async ({ browser }) => {
  await resetDb()
  adminCtx = await adminContext(browser)
  admin = await adminCtx.newPage()
  await uploadDataset(admin, WM)
  await uploadDataset(admin, SDH)
  await createOrg(admin, W_ORG, WM)
  await createOrg(admin, K_ORG, SDH)
  for (const [who, org, st] of [[w1, W_ORG, WM], [k1, K_ORG, SDH]] as const) {
    const link = await invite(admin, org, who.name, who.email, st)
    const ctx = await browser.newContext()
    await completeInvite(await ctx.newPage(), link, PASSWORD, st)
    await ctx.close()
  }
})
test.afterAll(async () => adminCtx?.close())

test('each station has its own dataset row and organizations', async () => {
  const data = await db<{ id: number; station: string; row_count: number }>('SELECT id, station, row_count FROM linehaulstation.dataset ORDER BY id')
  expect(data).toEqual([
    { id: 1, station: 'linehaulstation', row_count: 853 },
    { id: 2, station: 'securedrophook', row_count: 507 },
  ])
  const orgs = await db<{ name: string; station: string }>('SELECT name, station FROM linehaulstation.orgs ORDER BY name')
  expect(orgs).toEqual([
    { name: K_ORG, station: 'securedrophook' },
    { name: W_ORG, station: 'linehaulstation' },
  ])
})

test('a person can only sign in at their own station', async ({ page }) => {
  await signIn(page, w1.email, PASSWORD, SDH)
  await expect(page).toHaveURL(/\/securedrophook\/login\?error=invalid$/)
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible()
  await signIn(page, k1.email, PASSWORD, WM)
  await expect(page).toHaveURL(/\/linehaulstation\/login\?error=invalid$/)
  // The same wrong-station attempt counts as a failure, exactly like a wrong password.
  const fails = await db<{ n: number }>(`SELECT count(*)::int AS n FROM linehaulstation.login_attempts WHERE email = $1 AND NOT success`, [w1.email])
  expect(fails[0].n).toBe(1)
})

test('a session cookie copied to the other station is worthless there', async ({ browser }) => {
  const { ctx, page } = await signedIn(browser, w1, WM)
  const [wm] = (await ctx.cookies(`${BASE_URL}/linehaulstation/shortlist`)).filter((c) => c.name === WM.cookie)
  expect(wm).toBeTruthy()
  expect(wm.path).toBe('/linehaulstation')
  // The browser never sends the West Memphis cookie to /securedrophook.
  expect((await ctx.cookies(`${BASE_URL}/securedrophook/shortlist`)).map((c) => c.name)).not.toContain(WM.cookie)

  // Forge it under the Secure Drop Hook name: still signed out.
  const forged = await browser.newContext()
  await forged.addCookies([{ name: SDH.cookie, value: wm.value, url: `${BASE_URL}/securedrophook` }])
  const me = await forged.request.get('/securedrophook/api/me')
  expect(me.status()).toBe(401)
  const carriers = await forged.request.get('/securedrophook/api/carriers')
  expect(carriers.status()).toBe(401)
  const shortlist = await forged.request.get('/securedrophook/shortlist', { maxRedirects: 0 })
  expect([303, 307]).toContain(shortlist.status())
  expect(shortlist.headers()['location']).toMatch(/\/securedrophook\/login$/)
  await forged.close()
  // And it still works where it belongs.
  expect((await pageApi(page, '/me')).status).toBe(200)
  await ctx.close()
})

test('an invite for one station cannot be used at the other, and is not burned by trying', async ({ page }) => {
  w2Link = await invite(admin, W_ORG, w2.name, w2.email, WM)
  const token = w2Link.split('/').pop()!
  await page.goto(`/securedrophook/invite/${token}`)
  await expect(page.getByRole('heading', { name: 'This invite link has expired' })).toBeVisible()

  const origin = new URL(BASE_URL).origin
  const r = await page.request.post('/securedrophook/api/auth/invite', {
    form: { token, password: PASSWORD, confirm: PASSWORD, agree: 'yes' },
    headers: { Origin: origin },
    maxRedirects: 0,
  })
  expect(r.status()).toBe(303)
  expect(r.headers()['location']).toContain('error=invalid')
  const used = await db<{ used_at: Date | null }>(
    `SELECT i.used_at FROM linehaulstation.invites i JOIN linehaulstation.users u ON u.id = i.user_id WHERE u.email = $1`,
    [w2.email],
  )
  expect(used.every((x) => x.used_at === null)).toBe(true)

  // It still works at West Memphis.
  await completeInvite(page, w2Link, PASSWORD, WM)
})

test('carrier data, notes and statuses never cross stations', async ({ browser }) => {
  const k = await signedIn(browser, k1, SDH)
  const w = await signedIn(browser, w1, WM)

  const kData = await pageApi(k.page, '/carriers', 'GET', undefined, SDH)
  const kDots = (kData.json as { dot: string }[]).map((c) => c.dot)
  expect(kDots).toContain(K_DOT)
  expect(kDots).not.toContain(WM_DOT)
  const wData = await pageApi(w.page, '/carriers', 'GET', undefined, WM)
  const wDots = (wData.json as { dot: string }[]).map((c) => c.dot)
  expect(wDots).toContain(WM_DOT)
  expect(wDots).not.toContain(K_DOT)

  const added = await pageApi(k.page, '/notes', 'POST', { dot: K_DOT, text: 'Kingman-only note' }, SDH)
  const noteId = added.json.entry.notes.find((n: { text: string }) => n.text === 'Kingman-only note').id
  expect((await pageApi(w.page, `/notes/${noteId}`, 'PATCH', { text: 'hijacked' }, WM)).status).toBe(404)
  expect((await pageApi(w.page, `/notes/${noteId}`, 'DELETE', undefined, WM)).status).toBe(404)
  const wBook = await pageApi(w.page, '/book', 'GET', undefined, WM)
  expect(JSON.stringify(wBook.json)).not.toContain('Kingman-only note')

  // A West Memphis page calling the Secure Drop Hook API has no session there.
  expect((await pageApi(w.page, '/book', 'GET', undefined, SDH)).status).toBe(401)
  await k.ctx.close()
  await w.ctx.close()
})

test('one browser can hold both sessions; signing out of one leaves the other', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, w1.email, PASSWORD, WM)
  await page.waitForURL('**/linehaulstation/shortlist')
  await signIn(page, k1.email, PASSWORD, SDH)
  await page.waitForURL('**/securedrophook/shortlist')

  expect((await pageApi(page, '/me', 'GET', undefined, WM)).json.name).toBe(w1.name)
  expect((await pageApi(page, '/me', 'GET', undefined, SDH)).json.name).toBe(k1.name)

  await page.goto('/linehaulstation/shortlist')
  await page.evaluate(() => (document.querySelector('form.signout') as HTMLFormElement).submit())
  await page.waitForURL('**/linehaulstation/login?signedout=1')
  expect((await pageApi(page, '/me', 'GET', undefined, WM)).status).toBe(401)
  expect((await pageApi(page, '/me', 'GET', undefined, SDH)).status).toBe(200)
  await ctx.close()
})

test('the same email can have an account at each station, with its own password and session', async ({ browser }) => {
  const SDH_PASSWORD = 'kingman second password'
  const link = await invite(admin, K_ORG, w1.name, w1.email, SDH)
  expect(link).toMatch(/^\/securedrophook\/invite\//)
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await completeInvite(page, link, SDH_PASSWORD, SDH)

  const rows = await db<{ station: string; org: string }>(
    `SELECT u.station, o.name AS org FROM linehaulstation.users u JOIN linehaulstation.orgs o ON o.id = u.org_id WHERE u.email = $1 ORDER BY u.station`,
    [w1.email],
  )
  expect(rows).toEqual([
    { station: 'linehaulstation', org: W_ORG },
    { station: 'securedrophook', org: K_ORG },
  ])

  // Each account has its own password: the other station's password does not open it.
  const fresh = await browser.newContext()
  const p2 = await fresh.newPage()
  await signIn(p2, w1.email, PASSWORD, SDH)
  await expect(p2).toHaveURL(/\/securedrophook\/login\?error=invalid$/)
  await signIn(p2, w1.email, SDH_PASSWORD, WM)
  await expect(p2).toHaveURL(/\/linehaulstation\/login\?error=invalid$/)

  // With the right passwords, one browser holds both accounts, each in its own organization.
  await signIn(p2, w1.email, SDH_PASSWORD, SDH)
  await p2.waitForURL('**/securedrophook/shortlist')
  await signIn(p2, w1.email, PASSWORD, WM)
  await p2.waitForURL('**/linehaulstation/shortlist')
  expect((await pageApi(p2, '/me', 'GET', undefined, SDH)).json.org).toBe(K_ORG)
  expect((await pageApi(p2, '/me', 'GET', undefined, WM)).json.org).toBe(W_ORG)
  await fresh.close()
  await ctx.close()
})

test('admin: within one station an email still belongs to one organization', async () => {
  const other = 'Second Kingman client (test)'
  await createOrg(admin, other, SDH)
  await admin.goto(SDH.admin)
  await admin.getByLabel('Organization', { exact: true }).selectOption({ label: other })
  await admin.getByLabel('Full name').fill(k1.name)
  await admin.getByLabel('Email').fill(k1.email)
  await admin.getByRole('button', { name: 'Send invite', exact: true }).click()
  await expect(admin.getByText(`${k1.email} already belongs to another organization at this station.`)).toBeVisible()
})

test('admin pages and analytics show one station at a time; West Memphis stays the default', async () => {
  await admin.goto('/admin/linehaulstation')
  await expect(admin.getByRole('heading', { name: 'Linehaul Station', level: 1 })).toBeVisible()
  await expect(admin.getByRole('link', { name: W_ORG, exact: true })).toBeVisible()
  await expect(admin.getByRole('link', { name: K_ORG, exact: true })).toHaveCount(0)

  await admin.goto(SDH.admin)
  await expect(admin.getByRole('link', { name: K_ORG, exact: true })).toBeVisible()
  await expect(admin.getByRole('link', { name: W_ORG, exact: true })).toHaveCount(0)

  const whose = (p: Page) => p.getByRole('navigation', { name: 'Whose usage' })
  await admin.goto('/admin/analytics/linehaulstation?scope=all')
  await expect(admin.getByRole('heading', { name: 'Linehaul Station usage' })).toBeVisible()
  await expect(whose(admin).getByRole('link', { name: W_ORG, exact: true })).toBeVisible()
  await expect(whose(admin).getByRole('link', { name: K_ORG, exact: true })).toHaveCount(0)

  await admin.goto('/admin/analytics/linehaulstation?station=securedrophook&scope=all')
  await expect(admin.getByRole('heading', { name: 'Secure Drop Hook usage' })).toBeVisible()
  await expect(whose(admin).getByRole('link', { name: K_ORG, exact: true })).toBeVisible()
  await expect(whose(admin).getByRole('link', { name: W_ORG, exact: true })).toHaveCount(0)
})
