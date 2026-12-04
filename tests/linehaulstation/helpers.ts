import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import pg from 'pg'

export const BASE_URL = process.env.BASE_URL || 'http://localhost:3100'
export const ADMIN = { username: process.env.ADMIN_USER || 'admin', password: process.env.ADMIN_PASSWORD || 'local-admin-pass' }
export const CRON_SECRET = process.env.CRON_SECRET || 'local-cron-secret'
export const CARRIERS_JSON = process.env.CARRIERS_JSON || ''
export const PASSWORD = 'correct horse battery'

export async function db<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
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

export function carriersText(): string {
  if (!CARRIERS_JSON) throw new Error('Set CARRIERS_JSON to the path of carriers.json')
  return readFileSync(CARRIERS_JSON, 'utf8')
}

/** Uploads carriers.json through the admin page, the way Lanework staff will. */
export async function uploadDataset(admin: Page): Promise<void> {
  await admin.goto('/admin/linehaulstation')
  await admin.getByLabel('carriers.json file').setInputFiles({ name: 'carriers.json', mimeType: 'application/json', buffer: Buffer.from(carriersText()) })
  await expect(admin.getByText(/rows in this file/)).toBeVisible()
  await admin.getByRole('button', { name: 'Replace the carrier data' }).click()
  await expect(admin.getByText(/Saved .* carriers\./)).toBeVisible()
}

export async function createOrg(admin: Page, name: string): Promise<string> {
  await admin.goto('/admin/linehaulstation')
  await admin.getByLabel('Organization name').fill(name)
  await admin.getByRole('button', { name: 'Create organization' }).click()
  await expect(admin.getByText(`Created ${name}`)).toBeVisible()
  const rows = await db<{ id: string }>('SELECT id FROM linehaulstation.orgs WHERE name = $1', [name])
  return rows[0].id
}

/** Invites a person through the admin page and returns the invite link it shows. */
export async function invite(admin: Page, orgName: string, name: string, email: string): Promise<string> {
  await admin.goto('/admin/linehaulstation')
  await admin.getByLabel('Organization', { exact: true }).selectOption({ label: orgName })
  await admin.getByLabel('Full name').fill(name)
  await admin.getByLabel('Email').fill(email)
  await admin.getByRole('button', { name: 'Send invite', exact: true }).click()
  const link = admin.locator('input[readonly]').first()
  await expect(link).toHaveValue(/\/linehaulstation\/invite\//)
  return (await link.inputValue()).replace(/^https?:\/\/[^/]+/, '')
}

export async function completeInvite(page: Page, path: string, password = PASSWORD): Promise<void> {
  await page.goto(path)
  await page.getByLabel('New password').fill(password)
  await page.getByLabel('Type it again').fill(password)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Set password and sign in' }).click()
  await page.waitForURL('**/linehaulstation/shortlist')
}

export async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto('/linehaulstation/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** Same-origin JSON call from inside the signed-in page (cookies and Origin included). */
export async function pageApi(page: Page, path: string, method = 'GET', body?: unknown): Promise<{ status: number; json: any }> {
  return page.evaluate(
    async ({ path, method, body }) => {
      const r = await fetch('/linehaulstation/api' + path, {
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
    { path, method, body },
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
