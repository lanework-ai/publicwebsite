import { expect, test } from '@playwright/test'

// Signed out: nothing private is reachable, and the portal's headers are right.

test('signed-out pages redirect to sign-in', async ({ request }) => {
  for (const path of ['/linehaulstation/shortlist', '/linehaulstation/accept-terms', '/linehaulstation/anything']) {
    const r = await request.get(path, { maxRedirects: 0 })
    expect(r.status(), path).toBe(307)
    expect(r.headers()['location'], path).toMatch(/\/linehaulstation\/login$/)
  }
})

test('bare /linehaulstation redirects from the middleware', async ({ request }) => {
  const r = await request.get('/linehaulstation', { maxRedirects: 0 })
  expect(r.status()).toBe(307)
  expect(r.headers()['location']).toMatch(/\/linehaulstation\/login$/)
})

test('signed-out APIs return 401 and never data', async ({ request }) => {
  for (const path of ['/linehaulstation/api/carriers', '/linehaulstation/api/book', '/linehaulstation/api/me']) {
    const r = await request.get(path)
    expect(r.status(), path).toBe(401)
    expect(await r.text(), path).not.toContain('"dot"')
  }
  const origin = new URL(process.env.BASE_URL || 'http://localhost:3100').origin
  const w = await request.put('/linehaulstation/api/status', { data: { dot: '4253708', status: 'contacted' }, headers: { Origin: origin } })
  expect(w.status()).toBe(401)
})

test('the data and the page source are not at any public path', async ({ request }) => {
  for (const path of [
    '/carriers.json',
    '/source/carriers.json',
    '/index.html',
    '/shortlist.html',
    '/lib/linehaulstation/shortlist.html',
    '/linehaulstation/shortlist.html',
    '/linehaulstation/carriers.json',
  ]) {
    const r = await request.get(path, { maxRedirects: 0 })
    const body = await r.text()
    expect(body, path).not.toContain('How we built this shortlist')
    expect(body, path).not.toContain('"dot":"4253708"')
  }
})

test('unknown portal API paths return a JSON 404', async ({ request }) => {
  const r = await request.get('/linehaulstation/api/nope')
  expect(r.status()).toBe(404)
  expect(await r.json()).toEqual({ error: 'not_found' })
})

test('public portal pages load signed out, with the portal CSP', async ({ request }) => {
  for (const path of ['/linehaulstation/login', '/linehaulstation/terms', '/linehaulstation/privacy']) {
    const r = await request.get(path)
    expect(r.status(), path).toBe(200)
    const h = r.headers()
    expect(h['content-security-policy'], path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/)
    expect(h['content-security-policy'], path).toContain("frame-ancestors 'none'")
    expect(h['x-robots-tag'], path).toBe('noindex, nofollow')
    // The site-wide headers from next.config.ts still apply.
    expect(h['x-content-type-options'], path).toBe('nosniff')
    expect(h['permissions-policy'], path).toBeTruthy()
    expect(h['referrer-policy'], path).toBe('origin-when-cross-origin')
  }
})

test('JSON APIs do not run the middleware (no CSP header)', async ({ request }) => {
  const r = await request.get('/linehaulstation/api/me')
  expect(r.headers()['content-security-policy']).toBeUndefined()
  expect(r.headers()['cache-control']).toContain('no-store')
})

test('robots.txt keeps crawlers out of the portal', async ({ request }) => {
  const txt = await (await request.get('/robots.txt')).text()
  expect(txt).toContain('Disallow: /linehaulstation/')
})

test('the public site is unchanged: no portal CSP, still indexable', async ({ request }) => {
  const r = await request.get('/')
  expect(r.status()).toBe(200)
  expect(r.headers()['content-security-policy']).toBeUndefined()
  expect(r.headers()['x-robots-tag']).toBeUndefined()
})

test('/admin keeps its Basic Auth gate', async ({ request }) => {
  const r = await request.get('/admin/linehaulstation', { maxRedirects: 0 })
  expect(r.status()).toBe(401)
  expect(r.headers()['www-authenticate']).toContain('Basic')
})
