# Linehaul Station client portal

A private, signed-in version of the West Memphis carrier shortlist at
**lanework.ai/linehaulstation**, for named client teams (Jeff's company first). It runs
inside this site: same Next.js app, same Netlify site, same Supabase database, same
Resend sender. Notes and review statuses are shared within an organization and
invisible to every other organization. Usage is recorded openly, behind the login.

- People sign in with email and password. There is no public sign-up: Lanework
  invites each person from the admin page.
- Admin lives at **/admin/linehaulstation**, behind the existing `/admin` Basic Auth.
- Carrier data lives **only in the database**. It is never committed to git and never
  sits under `public/`.

## Stations

One codebase serves more than one station portal. Each station has its own address,
session cookie, carrier data, shortlist page, legal drafts and calendar day; people,
notes and usage are kept apart through the organization, which belongs to exactly one
station (`orgs.station`, migration `007_station_key.sql`).

| Station | Address | Cookie | Data row | Page and legal drafts | Days counted in |
|---|---|---|---|---|---|
| Linehaul Station (West Memphis) | `/linehaulstation` | `lw_station` | `dataset.id = 1` | `lib/linehaulstation/shortlist.html`, `legal/` | Chicago time |
| Secure Drop Hook (Kingman) | `/securedrophook` | `lw_sdh` | `dataset.id = 2` | `lib/linehaulstation/securedrophook/` | Arizona time |

- The registry is `lib/linehaulstation/stations.ts`. Route files under `app/<station>/`
  are thin wrappers around `lib/linehaulstation/handlers.ts` and `app/_station/pages.tsx`,
  so both stations run the same code.
- A session only counts at its own station; a person signing in at the other station gets
  the usual "Email or password is incorrect"; an invite link only works at its station.
- An email address can have one account at each station (migration
  `008_email_per_station.sql`): two separate accounts, with their own password, sessions,
  terms acceptance and usage. Within a station an email belongs to one organization.
  Failed sign-in attempts are counted per email address across both stations.
- Admin and analytics take `?station=securedrophook`; without it they show West Memphis,
  at the same addresses as before. Data upload, organizations and invites are per station.
- The daily digest sends one email per station that had activity (one claim per day).
- The two shortlist pages are separate copies: a fix to the shared page script (notes,
  tracking, export) must be made in both.

**Adding a station:** add it to `STATION_KEYS`/`STATIONS` in `stations.ts` and to
`paths.ts`, copy `app/securedrophook/` to `app/<new>/` and change the station name in each
wrapper, add two literal matcher entries in `middleware.ts`, add the page and legal drafts
under `lib/linehaulstation/<new>/` and to `bundled.ts`, add markers to
`scripts/check-linehaulstation-bundle.mjs`, `robots.ts`, and widen the `station` CHECK
constraints in a new migration.

## Where things are

| What | Where |
|---|---|
| The shortlist page (reviewed HTML, served behind login) | `lib/linehaulstation/shortlist.html` → `app/linehaulstation/shortlist/route.ts` |
| Sign-in, invite, accept-terms, terms, privacy pages | `app/linehaulstation/*/page.tsx` |
| JSON APIs used by the page | `app/linehaulstation/api/*` |
| Sessions, passwords, invites, seeding, tracking | `lib/linehaulstation/*` |
| Terms of Use and Privacy Notice (drafts) | `lib/linehaulstation/legal/TERMS.md`, `PRIVACY.md` |
| Admin | `app/admin/linehaulstation/*`; usage analytics at `app/admin/analytics/linehaulstation/page.tsx` |
| Emails (invite, sign-in alert, digest) | bottom of `lib/labs-email.ts` |
| Daily digest and housekeeping | `app/api/cron/linehaulstation-digest/route.ts`, called by `netlify/functions/drip-tick.mts` |
| Database tables | Postgres schema `linehaulstation`, created by `prisma/manual-migrations/006_linehaulstation.sql`; stations added by `007_station_key.sql`, one account per station per email by `008_email_per_station.sql` |
| Tests | `tests/linehaulstation/` (Playwright, run locally) |

## First-time setup

1. **Apply the migration** to Supabase before deploying the code (same convention as
   004 and 005). Either paste `prisma/manual-migrations/006_linehaulstation.sql` into
   the Supabase SQL editor, or run:
   ```
   node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/006_linehaulstation.sql
   ```
   It is additive (a new schema; nothing in `public` changes) and safe to re-run.
2. **Check the lockdown.** The `linehaulstation` schema has RLS on with no policies,
   and no privileges for the `anon` and `authenticated` roles, and it is not in the
   Data API's exposed schemas. A request to
   `https://<project>.supabase.co/rest/v1/users` with `Accept-Profile: linehaulstation`
   and the anon key must be refused.
3. **Netlify environment variables** (Site configuration → Environment variables). The
   portal reuses `DATABASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_EMAIL`,
   `ADMIN_USER`/`ADMIN_PASSWORD`, `CRON_SECRET` and `RATE_LIMIT_SALT`. Optional:
   `STATION_ALERT_EMAIL`, `STATION_SIGNIN_ALERTS=off`, `STATION_DIGEST=off`,
   `STATION_TERMS_CHANGES`. For deploy previews to work, the variables need to be
   scoped to **All deploy contexts**. Previews then use the production database, so
   delete any test organizations afterwards.
4. **Upload the data.** Open `/admin/linehaulstation`, choose `carriers.json`, confirm
   the row count, then select **Replace the carrier data**.

## Inviting Jeff (or anyone)

1. `/admin/linehaulstation` → **Organizations** → create "Jeff's company". It starts
   with Lanework's 75 research notes and the 2 carriers that failed the web check
   marked **Not a fit**.
2. **Invite someone**: choose the organization, enter their name and email, and select
   **Send invite**. They get a Lanework-branded email with a link to choose their own
   password. The link works once and lasts 7 days. Passwords are never emailed or
   typed by Lanework.
3. The admin page also shows the link. If the email doesn't arrive, send them that.

**Adding another client organization** is the same: create it, then invite its people.

**Reset a password** with **Reset password** on the person's row. This sends a fresh
invite and signs them out everywhere.

**Deactivate** stops someone at their next request, everywhere.

## Publishing new terms

1. Edit `lib/linehaulstation/legal/TERMS.md` or `PRIVACY.md`.
2. Raise `version` in that file's front-matter.
3. Set `STATION_TERMS_CHANGES` in Netlify to a one-line summary ("What changed").
4. Deploy. Everyone, admins' test accounts included, is asked to accept again at their
   next visit, and can only sign out until they do. Each acceptance adds a new row to
   `terms_acceptances`. Rows are never overwritten.

Before anyone is invited, counsel should review both drafts. The address and the
service providers (Netlify, Cloudflare, Supabase, Resend) are already correct, as is
the line that there is no session recording or third-party analytics. Still to fill in:
the legal entity name, mailing address, governing state, liability cap, retention
period and effective date (every remaining [bracketed] item). Then remove the DRAFT
banner at the top of each.

## What gets recorded

Recorded in the `events` table:

- On the server: sign-ins, sign-outs, completed invites and terms acceptances.
- From the page: page views, sections viewed, carriers opened, filter and sort changes,
  notes added, edited and deleted, status changes, CSV exports, and text-size and theme
  changes.

Visible-tab time is summed per person per day in `daily_active`. The page sends events
in one batch when the tab is hidden or closed, and otherwise at most every 5 minutes.

PostHog is **not** used on the portal, and session replay is not involved.

### Usage analytics

**/admin/analytics/linehaulstation** (behind the `/admin` password) reads those two
tables and shows usage over the last 7, 30 or 90 Chicago days:

- **Scope:** All clients (the default), one client organization, Lanework, or
  Everyone. Anyone with an `@lanework.ai` address counts as **Lanework**, whichever
  organization their account is in, so our own use never inflates a client's numbers.
  The domain is `STAFF_EMAIL_DOMAIN` in `lib/linehaulstation/config.ts`.
- **By organization** and **People** tables, with each person's name opening their own
  view: their numbers, the carriers they opened, their filters and searches, and their
  latest actions.
- Carrier names come from the stored dataset, not from what the browser sent.

The queries are in `lib/linehaulstation/analytics.ts`. They only run when an admin
opens the page.

## Emails

All emails use the Lanework template in `lib/labs-email.ts`, sent from
`Lanework <research@lanework.ai>`, with replies going to research@lanework.ai.

- **Invite:** to the person.
- **"{name} at {org} just signed in":** to `STATION_ALERT_EMAIL`, or `ADMIN_EMAIL` if
  that isn't set. Sent on the person's first sign-in of the day, in Chicago time.
- **Daily digest of client activity:** sent by the daily 14:00 UTC run, which is 8 am
  Chicago in winter and 9 am in summer. It covers the previous Chicago day, is never
  sent twice for the same day, and is skipped when there was no activity.

### Previewing emails

`node scripts/preview-drip-emails.mjs [outDir]` renders every Lanework email (drip
sequence, gated download, newsletter welcome, blog broadcast, contact notification,
and the portal's invite, sign-in alert and digest) to HTML without sending anything.
They all share one layout in `lib/labs-email.ts`, built from the design system, with
the logo from `public/email/lanework-logo.png`.

## Running it locally

```
# Postgres 16 running locally, then:
node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/006_linehaulstation.sql
node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/007_station_key.sql
node prisma/manual-migrations/run-migration.mjs prisma/manual-migrations/008_email_per_station.sql
```

The tests wipe the portal tables, so `tests/linehaulstation/helpers.ts` refuses any
`DATABASE_URL` that isn't on this machine. Keep the test settings in a separate checkout's
`.env.local` (or export them in the shell); never point them at Supabase.

`.env.local` needs at least `DATABASE_URL`, `RESEND_API_KEY` (any value),
`ADMIN_USER`, `ADMIN_PASSWORD`, `CRON_SECRET` and `RATE_LIMIT_SALT`. Add
`STATION_EMAIL_MODE=log` and `STATION_EMAIL_LOG_DIR=...` to write emails to files
instead of sending them, and `STATION_INSECURE_COOKIE=1` to sign in over plain http
with `npm start`.

```
npm run build && npx next start -p 3100
```

### Tests

The tests have their own `package.json`, so the site's dependencies and CI install time
don't change. They are excluded from the site's `tsconfig.json`.

```
cd tests/linehaulstation && npm install
set -a && . ../../.env.local && set +a
CARRIERS_JSON=/path/to/carriers.json CARRIERS_JSON_SDH=/path/to/kingman/carriers.json npx playwright test
```

They cover:

- signed-out access
- invites, including link-scanner safety and expiry
- rate limiting and cross-origin writes
- shared and isolated notes
- seeding
- the CSV export
- ETag 304s
- every tracked event
- terms re-acceptance
- deactivation
- the digest
- the usage analytics page (scopes, Lanework grouping, window edges, drill-down)
- CSP errors in a real browser
- layouts at 390 and 1280 px, in both themes, at 200% text size

## Keeping it cheap (free Netlify, Supabase and Cloudflare)

- **No heartbeat and no PostHog on the portal.** Events are batched.
- **`/api/carriers` sends an ETag**, so repeat visits get a 304 with no body. Warm
  functions also cache the dataset in memory.
- **Middleware runs only on portal pages.** The JSON APIs and the public site never
  invoke it.
- **The page arrives with the person's name and their organization's notes**, which
  saves two requests per visit.
- **No new scheduled function.** The digest rides on the existing daily `drip-tick`.
- **Production deploys only happen when something changed** (see `CLAUDE.md`).

## Known data issues (not fixed)

- 26 carriers have no distance (`mi` = 0): 21 in Ontario, 2 in Alberta, 2 in Quebec,
  and 1 in Little Rock, Arkansas. The page shows "Distance not available" for them.
- All 26 are labelled archetype B, "Far side". That is likely wrong for at least the
  Little Rock carrier (MO Watts Transportation Inc), which is about 130 miles away.

### Secure Drop Hook (Kingman) data, version 1.2

- Built from `Kingman_Carrier_Shortlist_v1.xlsx` (3 Nov 2026) by
  `build_securedrophook_carriers.py`, kept outside the repo with the data. 507 carriers:
  473 small, 34 mid. Fleets over 300 trucks are not included in this version.
- Version 1.2 has the authority check but not the later equipment check (hazardous
  materials, tank, flatbed, box truck) or the "already has its own Kingman yard" check.
  So hazardous-materials-heavy carriers (for example Silvicom) and carriers with their own
  Kingman yard (Central Trucking; one carrier is based in Kingman itself) are still listed.
  Diamond Trucking, a fuel tanker fleet with a Kingman terminal, is pre-marked Not a fit.
- 33 carriers have no road distance (mostly Canadian), so they show "Distance not
  available" and sit in the far-side group.
- The truck count (`tr`) is the carrier's live federal record count, not trucks seen in
  inspections as on the West Memphis page; the page labels it that way.
