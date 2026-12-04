# CLAUDE.md

## Deployments: GitHub Actions only, never Netlify builds

Netlify now bills by build minutes/credits and the allowance runs out quickly, so
**all deploys go through GitHub Actions** (`.github/workflows/deploy.yml`). The
workflow builds on GitHub's runners and only *uploads* the result to Netlify, which
keeps Netlify build usage near zero.

Each production deploy still costs 15 Netlify credits wherever it is built (the
team ran out on 2026-10-19; the free plan is 300 credits a month and pauses every
site when they run out), so production deploys are **batched weekly, and only
happen when something changed**:

- **Push to `main`:** runs `netlify build` on the runner as a free CI check. Nothing
  is uploaded or deployed.
- **Wednesdays 14:00 UTC (cron):** deploys the current `main` to production **only if
  it differs from what is live.** `.github/scripts/should-deploy.sh` reads the live
  deploy from the Netlify API (its title is the commit SHA) and compares. If nothing
  that ships has changed, the run stops in seconds and costs nothing. Before this
  check existed, the cron redeployed the same commit seven weeks running (105 credits).
- **Changes that never deploy on their own:** `.github/`, `docs/`, `tests/`,
  `playwright.config.ts`, `prisma/manual-migrations/`, `.env.example`, `CLAUDE.md`,
  `README.md`. They ship with the next real change.
- **Out-of-cycle deploy:** `gh workflow run deploy.yml`, **only when the user asks
  for one.** It ships whatever is on `main`, and is skipped too if nothing changed.
  Never deploy just because you pushed.
- **Forced deploy:** `gh workflow run deploy.yml -f force=true`, only when the user asks.
  Needed when the code is unchanged but the result isn't: a Netlify env var change,
  or a `.github` change that alters the build (for example the Node version).
- **Rollback lock:** if production was rolled back in the Netlify UI, it is locked
  and the run skips with a note saying so. Unlock it in Netlify to resume deploys.
- **Pull requests** still get a free draft preview at `pr-<number>--<site>.netlify.app`.
- **Do not** run `netlify deploy`, `netlify build`, or `netlify deploy --build` locally.
- **Do not** trigger deploys/builds through the Netlify UI, Netlify build hooks, or the
  Netlify MCP deploy tools.
- **Do not** re-enable Netlify's Git-triggered builds (Site configuration → Build &
  deploy → Stop builds must stay on), or every push builds twice.
- Netlify is still the host: site env vars/secrets live in the Netlify site settings
  and `netlify deploy --build` in CI pulls them from there. GitHub only holds
  `NETLIFY_AUTH_TOKEN` and `NETLIFY_SITE_ID`.
- If a deploy fails, read the GitHub Actions run logs (`gh run list`, `gh run view --log-failed`)
  rather than starting a Netlify build to debug.
