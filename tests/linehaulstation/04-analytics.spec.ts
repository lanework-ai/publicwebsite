import { expect, test, type Page } from '@playwright/test'
import { BASE_URL, adminContext, db, resetDb } from './helpers'

// /admin/analytics/linehaulstation: usage by organization and by person.
// Seeds events straight into the database with known timestamps, so every number
// on the page can be checked exactly.

test.describe.configure({ mode: 'serial' })

const PATH = '/admin/analytics/linehaulstation'
const TZ = 'America/Chicago'
const ORG_A = 'West Memphis (test)'
const ORG_B = 'Other Co (test)'
const ids: Record<string, string> = {}

/** A timestamp N Chicago days before today, at a Chicago wall-clock time. */
const chicagoAt = (daysAgo: number, time: string) =>
  `(((now() AT TIME ZONE '${TZ}')::date - ${daysAgo}) + time '${time}') AT TIME ZONE '${TZ}'`

async function ev(user: string, event: string, props: object = {}, at = `now() - interval '1 minute'`, times = 1) {
  for (let i = 0; i < times; i++) {
    await db(
      `INSERT INTO linehaulstation.events (user_id, org_id, event, props, at)
       SELECT id, org_id, $2, $3::jsonb, ${at} FROM linehaulstation.users WHERE id = $1`,
      [ids[user], event, JSON.stringify(props)],
    )
  }
}

async function seed() {
  await resetDb()
  await db(
    `INSERT INTO linehaulstation.dataset (id, carriers, version, row_count)
     VALUES (1, $1::jsonb, 'test', 1)`,
    [JSON.stringify([{ dot: '111', n: 'REAL CARRIER ONE' }])],
  )
  const [a] = await db<{ id: string }>(`INSERT INTO linehaulstation.orgs (name) VALUES ($1) RETURNING id`, [ORG_A])
  const [b] = await db<{ id: string }>(`INSERT INTO linehaulstation.orgs (name) VALUES ($1) RETURNING id`, [ORG_B])
  ids.orgA = a.id
  ids.orgB = b.id
  const person = async (key: string, org: string, name: string, email: string) => {
    const [u] = await db<{ id: string }>(
      `INSERT INTO linehaulstation.users (org_id, name, email, password_hash) VALUES ($1, $2, $3, 'x') RETURNING id`,
      [org, name, email],
    )
    ids[key] = u.id
  }
  await person('ann', a.id, 'Ann Able', 'ann@client.test')
  await person('bob', a.id, 'Bob Idle', 'bob@client.test')
  await person('cara', b.id, 'Cara Cole', 'cara@other.test')
  // Lanework staff inside a client org: must count as Lanework, never as the client.
  await person('staff', a.id, 'Lanework Team', 'team@lanework.ai')

  // Ann, inside the last 7 days
  await ev('ann', 'login', {}, undefined, 2)
  await ev('ann', 'page_view', { path: '/linehaulstation/shortlist' }, undefined, 3)
  await ev('ann', 'carrier_open', { dot: '111', name: 'FAKE NAME' }, undefined, 2)
  await ev('ann', 'carrier_open', { dot: '222', name: 'Sent Name Two' })
  await ev('ann', 'note_added', { dot: '111' })
  await ev('ann', 'status_changed', { dot: '111', status: 'to-contact' })
  await ev('ann', 'filter_change', { filter: 'fArch', value: 'L' })
  await ev('ann', 'filter_change', { filter: 'search', value: 'Watts' })
  await ev('ann', 'sort_change', { key: 'mi', dir: 1 })
  await ev('ann', 'section_view', { section: 'review' })
  await ev('ann', 'export_csv', { rows: 5 })
  // Window edges: 00:10 six Chicago days ago is in 7d; 23:50 seven days ago is not.
  await ev('ann', 'page_view', {}, chicagoAt(6, '00:10'))
  await ev('ann', 'page_view', {}, chicagoAt(7, '23:50'))
  // Ten days ago: in 30d only.
  await ev('ann', 'page_view', {}, `now() - interval '10 days'`)

  await ev('cara', 'login')
  await ev('cara', 'page_view')
  await ev('cara', 'carrier_open', { dot: '111', name: 'REAL CARRIER ONE' })

  await ev('staff', 'login')
  await ev('staff', 'page_view', {}, undefined, 5)
  await ev('staff', 'carrier_open', { dot: '111' }, undefined, 4)

  await db(
    `INSERT INTO linehaulstation.daily_active (user_id, day, seconds) VALUES
       ($1, (now() AT TIME ZONE '${TZ}')::date, 600),
       ($2, (now() AT TIME ZONE '${TZ}')::date, 300),
       ($3, (now() AT TIME ZONE '${TZ}')::date, 1200)`,
    [ids.ann, ids.cara, ids.staff],
  )
}

/** The value printed under a stat card's label. */
async function card(page: Page, label: string): Promise<string> {
  const lab = page.locator('.ll-label').filter({ hasText: new RegExp(`^${label}$`) })
  return (await lab.locator('xpath=following-sibling::div[1]').innerText()).trim()
}

async function cards(page: Page, labels: string[]) {
  const out: Record<string, string> = {}
  for (const l of labels) out[l] = await card(page, l)
  return out
}

const ALL = ['Active people', 'Visits', 'Sign-ins', 'Active time', 'Carriers opened', 'Notes', 'Status changes', 'CSV exports']

let page: Page

test.beforeAll(async ({ browser }) => {
  await resetDb()
  page = await (await adminContext(browser)).newPage()
})

test('needs the admin password', async ({ request }) => {
  const r = await request.get(BASE_URL + PATH)
  expect(r.status()).toBe(401)
})

test('renders empty states when nothing exists yet', async () => {
  const r = await page.goto(PATH)
  expect(r?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Linehaul Station usage' })).toBeVisible()
  expect(await card(page, 'Visits')).toBe('0')
  await expect(page.getByText('No activity in this window yet.').first()).toBeVisible()
  await expect(page.getByText('No organizations yet.')).toBeVisible()
})

test('all clients (default) excludes Lanework staff, even inside a client org', async () => {
  await seed()
  await page.goto(PATH + '?range=7d')
  expect(await cards(page, ALL)).toEqual({
    'Active people': '2',
    Visits: '5',
    'Sign-ins': '3',
    'Active time': '15m',
    'Carriers opened': '4',
    Notes: '1',
    'Status changes': '1',
    'CSV exports': '1',
  })
  await expect(page.getByText('of 3 with access')).toBeVisible()
  // Tables agree with the cards.
  const orgs = page.locator('table').first()
  await expect(orgs.getByRole('row', { name: new RegExp(ORG_A.replace(/[()]/g, '\\$&')) })).toContainText('1 / 2')
  await expect(orgs).not.toContainText('Lanework')
  const people = page.locator('table').nth(1)
  await expect(people).not.toContainText('Lanework Team')
  await expect(people.getByRole('row', { name: /Ann Able/ })).toContainText('4')
})

test('the 7-day window is exact at Chicago midnight; 30 days includes older visits', async () => {
  await page.goto(PATH + `?user=${ids.ann}&range=7d`)
  expect(await card(page, 'Visits')).toBe('4')
  await page.goto(PATH + `?user=${ids.ann}&range=30d`)
  expect(await card(page, 'Visits')).toBe('6')
})

test('Lanework scope shows only staff; one org is isolated; everyone is the sum', async () => {
  await page.goto(PATH + '?scope=lanework&range=7d')
  expect(await cards(page, ['Active people', 'Visits', 'Carriers opened', 'Active time'])).toEqual({
    'Active people': '1',
    Visits: '5',
    'Carriers opened': '4',
    'Active time': '20m',
  })
  await expect(page.locator('table').nth(1)).toContainText('Lanework Team')
  await expect(page.locator('body')).not.toContainText('Ann Able')

  await page.goto(PATH + `?scope=${ids.orgA}&range=7d`)
  expect(await cards(page, ['Active people', 'Visits', 'Carriers opened'])).toEqual({
    'Active people': '1',
    Visits: '4',
    'Carriers opened': '3',
  })
  await expect(page.getByText('of 2 with access')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('Cara Cole')

  await page.goto(PATH + '?scope=all&range=7d')
  expect(await cards(page, ['Active people', 'Visits', 'Carriers opened', 'Active time'])).toEqual({
    'Active people': '3',
    Visits: '10',
    'Carriers opened': '8',
    'Active time': '35m',
  })
  await expect(page.locator('table').first()).toContainText('Lanework')
})

test('person drill-down shows only their actions, with readable details', async () => {
  await page.goto(PATH + `?user=${ids.ann}&range=7d`)
  await expect(page.getByText('ann@client.test')).toBeVisible()
  const recent = page.locator('table').last()
  await expect(recent).toContainText('Opened a carrier')
  await expect(recent).toContainText('REAL CARRIER ONE (DOT 111)')
  await expect(recent).toContainText('Sent Name Two (DOT 222)')
  await expect(recent).toContainText('REAL CARRIER ONE (DOT 111) → To contact')
  await expect(recent).toContainText('Archetype: Metro')
  await expect(recent).toContainText('Search “Watts”')
  await expect(recent).toContainText('Distance, ascending')
  await expect(recent).not.toContainText('Lanework Team')
  // The name the browser sent is never trusted over the stored dataset.
  await expect(page.locator('body')).not.toContainText('FAKE NAME')
  await expect(page.getByText('Top searches')).toBeVisible()
  await expect(page.getByText('“watts”', { exact: true })).toBeVisible()
  await expect(page.getByTitle('Carrier list')).toBeVisible()
})

test('bad or unknown parameters fall back to all clients', async () => {
  for (const q of ['?user=not-a-uuid', '?user=00000000-0000-4000-8000-000000000000']) {
    await page.goto(PATH + q + '&range=7d')
    await expect(page.getByText('That person was not found, so this shows all clients.')).toBeVisible()
    expect(await card(page, 'Visits')).toBe('5')
  }
  for (const q of ['?scope=garbage', "?scope=x'%20OR%201=1--", '?scope=00000000-0000-4000-8000-000000000000']) {
    const r = await page.goto(PATH + q + '&range=7d')
    expect(r?.status()).toBe(200)
    expect(await card(page, 'Visits')).toBe('5')
  }
})

test('the range toggle keeps the scope, and the scope links keep the range', async () => {
  await page.goto(PATH + '?scope=lanework&range=7d')
  await expect(page.getByRole('link', { name: '90d' })).toHaveAttribute('href', `${PATH}?scope=lanework&range=90d`)
  await expect(page.getByRole('link', { name: 'Everyone' })).toHaveAttribute('href', `${PATH}?scope=all&range=7d`)
})

for (const width of [390, 1280]) {
  test(`no sideways scrolling at ${width}px`, async ({ browser }) => {
    const ctx = await adminContext(browser)
    const p = await ctx.newPage()
    await p.setViewportSize({ width, height: 900 })
    for (const q of ['?range=7d', '?scope=all', `?user=${ids.ann}`]) {
      await p.goto(PATH + q)
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(over, `${q} at ${width}px`).toBeLessThanOrEqual(0)
    }
    await ctx.close()
  })
}

test('the other admin pages still render and link here', async () => {
  const r1 = await page.goto('/admin/linehaulstation')
  expect(r1?.status()).toBe(200)
  await expect(page.getByRole('link', { name: 'Usage analytics →' })).toHaveAttribute('href', PATH)
  await expect(page.getByRole('link', { name: 'Usage', exact: true }).first()).toHaveAttribute('href', new RegExp(`${PATH}\\?user=`))
  const r2 = await page.goto('/admin/analytics')
  expect(r2?.status()).toBe(200)
})
