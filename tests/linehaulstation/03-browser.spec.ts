import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { adminContext, completeInvite, createOrg, invite, resetDb, uploadDataset } from './helpers'

// In a real browser: no CSP violations, no PostHog or pixels, nothing leaves the
// portal through client-side navigation, and the layouts hold at phone and desktop
// widths, in both themes, at 200% text size.

test.describe.configure({ mode: 'serial' })

const SHOTS = process.env.SHOTS_DIR || 'screenshots'
let inviteLink = ''
let storage: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>

test.beforeAll(async ({ browser }) => {
  mkdirSync(SHOTS, { recursive: true })
  await resetDb()
  const ctx = await adminContext(browser)
  const admin = await ctx.newPage()
  await uploadDataset(admin)
  await createOrg(admin, 'Browser Test Co')
  inviteLink = await invite(admin, 'Browser Test Co', 'Dana Diaz', 'dana@browser.test')
  const second = await invite(admin, 'Browser Test Co', 'Eli Evans', 'eli@browser.test')
  await ctx.close()

  const userCtx = await browser.newContext()
  const p = await userCtx.newPage()
  await completeInvite(p, second)
  storage = await userCtx.storageState()
  await userCtx.close()
})

function watch(page: Page) {
  const problems: string[] = []
  const thirdParty: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.hostname !== 'localhost' && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) thirdParty.push(r.url())
    if (/posthog|\/api\/v1\/m\//.test(r.url())) thirdParty.push(r.url())
  })
  return { problems, thirdParty }
}

test('no CSP errors, console errors or third-party requests on any portal page', async ({ browser }) => {
  const anon = await browser.newContext()
  for (const path of ['/linehaulstation/login', '/linehaulstation/terms', '/linehaulstation/privacy', inviteLink, '/linehaulstation/nope']) {
    const page = await anon.newPage()
    const w = watch(page)
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    expect(w.problems, path).toEqual([])
    expect(w.thirdParty, path).toEqual([])
    await page.close()
  }
  await anon.close()

  const ctx = await browser.newContext({ storageState: storage })
  const page = await ctx.newPage()
  const w = watch(page)
  await page.goto('/linehaulstation/shortlist')
  await expect(page.locator('#tbody tr[data-idx]').first()).toBeVisible()
  await page.locator('#tbody tr[data-idx]').first().click()
  await page.locator('#pText').fill('CSP check note')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await page.locator('#pClose').click()
  await page.waitForLoadState('networkidle')
  expect(w.problems).toEqual([])
  expect(w.thirdParty).toEqual([])
  await ctx.close()
})

test('the 404 page is the portal’s own, without the public site’s nav or pixels', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: storage })
  const page = await ctx.newPage()
  const r = await page.goto('/linehaulstation/does-not-exist')
  expect(r?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(page.locator('.lhs-brand')).toBeVisible()
  expect(await page.locator('nav[aria-label="Primary"], .ll-skip').count()).toBe(0)
  await ctx.close()
})

test('portal pages only link inside the portal or to email: no client-side hop to the public site', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: storage })
  const page = await ctx.newPage()
  for (const path of ['/linehaulstation/terms', '/linehaulstation/does-not-exist', '/linehaulstation/shortlist']) {
    await page.goto(path)
    const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href') || ''))
    const outside = hrefs.filter(
      (h) => !h.startsWith('#') && !h.startsWith('/linehaulstation') && !h.startsWith('mailto:') && !h.startsWith('tel:') && !h.startsWith('https://safer.fmcsa.dot.gov'),
    )
    expect(outside, path).toEqual([])
  }
  await ctx.close()
})

test('visiting the portal leaves no PostHog opt-out behind for the public site', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: storage })
  const page = await ctx.newPage()
  await page.goto('/linehaulstation/shortlist')
  await expect(page.locator('#tbody tr[data-idx]').first()).toBeVisible()
  await page.goto('/linehaulstation/login')
  const keys = await page.evaluate(() => [...Object.keys(localStorage), document.cookie].join(' '))
  expect(keys).not.toMatch(/opt_in_out|__ph_opt/)
  await ctx.close()
})

for (const width of [390, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    for (const size of [1, 2]) {
      test(`layout holds at ${width}px, ${theme} theme, ${size * 100}% text`, async ({ browser }) => {
        const ctx = await browser.newContext({ storageState: storage, viewport: { width, height: 900 } })
        await ctx.addInitScript(
          ([t, s]) => {
            localStorage.setItem('lw-theme', t as string)
            localStorage.setItem('lw-text-size', String(s))
          },
          [theme, size],
        )
        const page = await ctx.newPage()
        const tag = `${width}-${theme}-${size * 100}`

        for (const [name, path] of [
          ['shortlist', '/linehaulstation/shortlist'],
          ['terms', '/linehaulstation/terms'],
        ] as const) {
          await page.goto(path)
          if (name === 'shortlist') await expect(page.locator('#tbody tr[data-idx]').first()).toBeVisible()
          if (name === 'shortlist') await page.screenshot({ path: `${SHOTS}/${tag}-shortlist-top.png` })
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
          expect(overflow, `${name} horizontal overflow`).toBeLessThanOrEqual(1)
          if (name === 'shortlist') {
            await expect(page.getByRole('button', { name: 'Export notes (CSV)' })).toBeVisible()
            // Sign out lives in the account menu, which opens and closes on Escape.
            await page.locator('#acctMenu summary').click()
            await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden()
            await page.locator('#tbody tr[data-idx]').first().click()
            await expect(page.locator('#pNotes')).toBeVisible()
            await page.waitForTimeout(700) // let the panel finish sliding in
            await page.screenshot({ path: `${SHOTS}/${tag}-shortlist-panel.png` })
            await page.locator('#pClose').click()
          }
          await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png` })
        }

        // Signed-out pages, with the same saved preferences.
        const anon = await browser.newContext({ viewport: { width, height: 900 } })
        await anon.addInitScript(
          ([t, s]) => {
            localStorage.setItem('lw-theme', t as string)
            localStorage.setItem('lw-text-size', String(s))
          },
          [theme, size],
        )
        const lp = await anon.newPage()
        for (const [name, path] of [
          ['login', '/linehaulstation/login'],
          ['invite', inviteLink],
        ] as const) {
          await lp.goto(path)
          await expect(lp.locator('.lhs')).toHaveAttribute('data-theme', theme)
          const overflow = await lp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
          expect(overflow, `${name} horizontal overflow`).toBeLessThanOrEqual(1)
          const btn = lp.locator('button[type="submit"]').first()
          const box = await btn.boundingBox()
          expect(box!.height, `${name} button height`).toBeGreaterThanOrEqual(48)
          const inputFont = await lp.locator('input.lhs-input').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
          expect(inputFont, `${name} input font size`).toBeGreaterThanOrEqual(16)
          await lp.screenshot({ path: `${SHOTS}/${tag}-${name}.png`, fullPage: true })
        }
        await anon.close()
        await ctx.close()
      })
    }
  }
}

test('efficiency: requests and bytes for a typical visit', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: storage })
  const page = await ctx.newPage()
  // Bytes actually transferred (Chrome reports a revalidated 304 to the page as a
  // cached 200, so the body size on the wire is the real signal).
  const reqs: { url: string; status: number; bytes: number; inm: boolean }[] = []
  page.on('requestfinished', async (r) => {
    const sizes = await r.sizes()
    const headers = await r.allHeaders()
    reqs.push({ url: new URL(r.url()).pathname, status: (await r.response())?.status() ?? 0, bytes: sizes.responseBodySize, inm: !!headers['if-none-match'] })
  })
  await page.goto('/linehaulstation/shortlist')
  await expect(page.locator('#tbody tr[data-idx]').first()).toBeVisible()
  // A short working session: open three carriers, change a status, add a note.
  for (let i = 0; i < 3; i++) {
    await page.locator('#tbody tr[data-idx]').nth(i).click()
    await page.locator('#pClose').click()
  }
  await page.locator('#tbody tr[data-idx]').first().click()
  await page.locator('#pStatus button[data-st="to-contact"]').click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await page.locator('#pText').fill('Efficiency check note')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(page.locator('#saveToast')).toHaveText('Saved')
  await page.locator('#pClose').click()
  // Reload once: the carrier data should come back as a 304 with no body.
  await page.reload()
  await expect(page.locator('#tbody tr[data-idx]').first()).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(500)
  const portal = reqs.filter((r) => r.url.startsWith('/linehaulstation'))
  const carriers = portal.filter((r) => r.url === '/linehaulstation/api/carriers')
  console.log('[efficiency] portal requests:', portal.length, JSON.stringify(portal.map((r) => `${r.status} ${r.url} ${r.bytes}B${r.inm ? ' (revalidated)' : ''}`)))
  expect(carriers).toHaveLength(2)
  expect(carriers[0].bytes).toBeGreaterThan(300_000) // first visit: the full list
  expect(carriers[1].inm).toBe(true) // reload: the browser revalidates with the ETag...
  expect(carriers[1].bytes).toBe(0) // ...and gets a 304, no body
  expect(portal.filter((r) => r.url === '/linehaulstation/api/track').length).toBeLessThanOrEqual(1)
  expect(reqs.filter((r) => !r.url.startsWith('/linehaulstation'))).toEqual([])
  await ctx.close()
})

// The header: one tidy main row at every width, aligned with the content and footer,
// with the section in view underlined.
for (const width of [768, 1024, 1333, 1440, 1920]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`header is compact and aligned at ${width}px, ${theme} theme`, async ({ browser }) => {
      const ctx = await browser.newContext({ storageState: storage, viewport: { width, height: 900 } })
      await ctx.addInitScript((t) => localStorage.setItem('lw-theme', t as string), theme)
      const page = await ctx.newPage()
      await page.goto('/linehaulstation/shortlist')
      await expect(page.locator('#tbody tr[data-idx]').first()).toBeVisible()

      const row = await page.locator('#siteHead .nav').boundingBox()
      expect(row!.height, 'main header row height').toBeLessThanOrEqual(72)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)

      const brand = await page.locator('#siteHead .brand').boundingBox()
      const h1 = await page.locator('#overview h1').boundingBox()
      const foot = await page.locator('.foot .foot-brand').boundingBox()
      expect(Math.abs(brand!.x - h1!.x), 'brand and content line up').toBeLessThanOrEqual(1)
      expect(Math.abs(foot!.x - h1!.x), 'footer and content line up').toBeLessThanOrEqual(1)
      const exp = await page.getByRole('button', { name: 'Export notes (CSV)' }).boundingBox()
      expect(exp!.y + exp!.height, 'export sits in the main row').toBeLessThanOrEqual(row!.y + row!.height + 1)

      if (width >= 900) {
        await expect(page.locator('.nav-links a[href="#overview"]')).toHaveAttribute('aria-current', 'true')
        await page.locator('#review').scrollIntoViewIfNeeded()
        await page.evaluate(() => document.getElementById('review')!.scrollIntoView())
        await expect(page.locator('.nav-links a[href="#review"]')).toHaveAttribute('aria-current', 'true')
        await expect(page.locator('.nav-links a[href="#overview"]')).not.toHaveAttribute('aria-current', 'true')
      } else {
        await expect(page.locator('.secnav')).toBeHidden()
        await expect(page.locator('#sectionsMenu summary')).toBeVisible()
      }
      await page.locator('#acctMenu summary').click()
      await expect(page.locator('#who')).toContainText('Signed in as')
      await page.mouse.click(5, 600)
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden()
      await page.screenshot({ path: `${SHOTS}/header-${width}-${theme}.png` })
      await ctx.close()
    })
  }
}
