import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import pg from 'pg'

export const BASE_URL = process.env.BASE_URL || 'http://localhost:3100'
export const ADMIN = { username: process.env.ADMIN_USER || 'admin', password: process.env.ADMIN_PASSWORD || 'local-admin-pass' }
export const CRON_SECRET = process.env.CRON_SECRET || 'local-cron-secret'
export const CARRIERS_JSON = process.env.CARRIERS_JSON || ''
/** The Kingman (Secure Drop Hook) carriers.json, for the second station's specs. */
export const CARRIERS_JSON_SDH = process.env.CARRIERS_JSON_SDH || ''

/** A station portal under test. Helpers default to West Memphis, so the original specs read as before. */
export type St = { key: 'linehaulstation' | 'securedrophook'; base: string; cookie: string; admin: string; file: () => string }
export const WM: St = { key: 'linehaulstation', base: '/linehaulstation', cookie: 'lw_station', admin: '/admin/linehaulstation', file: () => CARRIERS_JSON }
export const SDH: St = {
  key: 'securedrophook',
  base: '/securedrophook',
  cookie: 'lw_sdh',
  admin: '/admin/linehaulstation?station=securedrophook',
  file: () => CARRIERS_JSON_SDH,
}
export const PASSWORD = 'correct horse battery'

/**
 * The tests TRUNCATE the portal tables, so they must never reach a shared database.
 * Every query goes through here, and this refuses any host other than this machine.
 */
export function localDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL || ''
  let host = ''
  try {
    host = new URL(raw).hostname
  } catch {
    throw new Error('DATABASE_URL is missing or not a URL. The tests only run against a local Postgres.')
  }
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) {
    throw new Error(`Refusing to run: DATABASE_URL points at "${host}", not this machine. The tests wipe the portal tables.`)
  }
  return raw
}

export async function db<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: localDatabaseUrl() })
  await client.connect()
  try {
    return (await client.query(sql, params)).rows as T[]
  } finally {
    await client.end()
  }
}

export async function resetDb(): Promise<void> {
  await db(`TRUNCATE linehaulstation.orgs, linehaulstation.dataset, linehaulstation.login_attempts,
            linehaulstation.digest_runs, linehaulstation.events CASCADE`)
}

export async function adminContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ httpCredentials: ADMIN })
}

export function carriersText(st: St = WM): string {
  const file = st.file()
  if (!file) throw new Error(st === WM ? 'Set CARRIERS_JSON to the path of carriers.json' : 'Set CARRIERS_JSON_SDH to the path of the Kingman carriers.json')
  return readFileSync(file, 'utf8')
}

/** Uploads carriers.json through the admin page, the way Lanework staff will. */
export async function uploadDataset(admin: Page, st: St = WM, text: string = carriersText(st)): Promise<void> {
  await admin.goto(st.admin)
  await admin.getByLabel('carriers.json file').setInputFiles({ name: 'carriers.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  await expect(admin.getByText(/rows in this file/)).toBeVisible()
  await admin.getByRole('button', { name: 'Replace the carrier data' }).click()
  await expect(admin.getByText(/Saved .* carriers\./)).toBeVisible()
}

export async function createOrg(admin: Page, name: string, st: St = WM): Promise<string> {
  await admin.goto(st.admin)
  await admin.getByLabel('Organization name').fill(name)
  await admin.getByRole('button', { name: 'Create organization' }).click()
  await expect(admin.getByText(`Created ${name}`)).toBeVisible()
  const rows = await db<{ id: string }>('SELECT id FROM linehaulstation.orgs WHERE name = $1', [name])
  return rows[0].id
}

/** Invites a person through the admin page and returns the invite link it shows. */
export async function invite(admin: Page, orgName: string, name: string, email: string, st: St = WM): Promise<string> {
  await admin.goto(st.admin)
  await admin.getByLabel('Organization', { exact: true }).selectOption({ label: orgName })
  await admin.getByLabel('Full name').fill(name)
  await admin.getByLabel('Email').fill(email)
  await admin.getByRole('button', { name: 'Send invite', exact: true }).click()
  const link = admin.locator('input[readonly]').first()
  await expect(link).toHaveValue(new RegExp(`${st.base}/invite/`))
  return (await link.inputValue()).replace(/^https?:\/\/[^/]+/, '')
}

export async function completeInvite(page: Page, path: string, password = PASSWORD, st: St = WM): Promise<void> {
  await page.goto(path)
  await page.getByLabel('New password').fill(password)
  await page.getByLabel('Type it again').fill(password)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Set password and sign in' }).click()
  await page.waitForURL(`**${st.base}/shortlist`)
}

export async function signIn(page: Page, email: string, password = PASSWORD, st: St = WM): Promise<void> {
  await page.goto(`${st.base}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** Same-origin JSON call from inside the signed-in page (cookies and Origin included). */
export async function pageApi(page: Page, path: string, method = 'GET', body?: unknown, st: St = WM): Promise<{ status: number; json: any }> {
  return page.evaluate(
    async ({ path, method, body, base }) => {
      const r = await fetch(base + '/api' + path, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await r.text()
      let json: unknown = null
      try {
        json = JSON.parse(text)
      } catch {}
      return { status: r.status, json }
    },
    { path, method, body, base: st.base },
  )
}

export async function events(email: string): Promise<string[]> {
  const rows = await db<{ event: string }>(
    `SELECT e.event FROM linehaulstation.events e JOIN linehaulstation.users u ON u.id = e.user_id WHERE u.email = $1 ORDER BY e.id`,
    [email],
  )
  return rows.map((r) => r.event)
}

export function api(request: APIRequestContext) {
  return request
}
