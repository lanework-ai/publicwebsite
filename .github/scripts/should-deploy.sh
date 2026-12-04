#!/usr/bin/env bash
# Decide whether a scheduled or manual production deploy is worth its 15 Netlify
# credits. Prints a reason, writes `deploy=true|false` to $GITHUB_OUTPUT and the
# reason to $GITHUB_STEP_SUMMARY.
#
# Fails safe: anything unexpected (API error, unreadable deploy, commit we can't
# fetch) means DEPLOY. Only a confirmed "nothing that ships has changed" skips.
#
# Inputs (env):
#   NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID  read the live deploy from the Netlify API
#   FORCE=true                           deploy even if nothing changed
#   SITE_JSON_FILE                       testing only: read this file instead of the API
#   SKIP_FETCH=1                         testing only: don't `git fetch` the live commit

set -uo pipefail

# Paths that never change what gets deployed. A change ONLY in these skips the deploy.
# .github is here because workflow edits don't change the site; if one changes the
# build itself (e.g. the Node version), run the workflow manually with force=true.
IGNORED=(
  ':!.github'
  ':!docs'
  ':!tests'
  ':!playwright.config.ts'
  ':!prisma/manual-migrations'
  ':!.env.example'
  ':!CLAUDE.md'
  ':!README.md'
)

decide() {
  echo "deploy=$1" >> "${GITHUB_OUTPUT:-/dev/null}"
  echo "$2"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$2" >> "$GITHUB_STEP_SUMMARY"; fi
  exit 0
}

# 1. Which deploy is live right now?
if [ -n "${SITE_JSON_FILE:-}" ]; then
  site=$(cat "$SITE_JSON_FILE" 2>/dev/null) || site=''
else
  site=$(curl -fsS --max-time 20 \
    -H "Authorization: Bearer ${NETLIFY_AUTH_TOKEN:-}" \
    "https://api.netlify.com/api/v1/sites/${NETLIFY_SITE_ID:-}" 2>/dev/null) || site=''
fi

if [ -z "$site" ] || ! jq -e . >/dev/null 2>&1 <<<"$site"; then
  decide true "Couldn't read the live deploy from Netlify, so deploying to be safe."
fi

# 2. A rollback in the Netlify UI locks production, and netlify-cli refuses to deploy
#    over a lock when it isn't interactive. Deploying would just fail, so skip and say why.
if [ "$(jq -r '.published_deploy.locked // false' <<<"$site")" = "true" ]; then
  decide false "Skipped: production is locked (a rollback in Netlify). Unlock it in Netlify to resume deploys."
fi

if [ "${FORCE:-}" = "true" ]; then
  decide true "Deploying: forced from a manual run."
fi

# 3. The live commit. CI deploys with --message "$GITHUB_SHA", which Netlify stores as the title.
live=$(jq -r '.published_deploy.title // ""' <<<"$site")
if ! [[ "$live" =~ ^[0-9a-f]{40}$ ]]; then
  decide true "The live deploy isn't labelled with a commit (title: '${live:0:60}'), so deploying to be safe."
fi

head=$(git rev-parse HEAD)
if [ "$live" = "$head" ]; then
  decide false "Skipped: ${head:0:7} is already live. Nothing to deploy."
fi

# 4. Compare. Only an exit code of 0 (no differences) skips.
if [ "${SKIP_FETCH:-}" != "1" ]; then
  git fetch --no-tags --quiet --depth=1 origin "$live" 2>/dev/null || true
fi
git diff --quiet "$live" "$head" -- . "${IGNORED[@]}" 2>/dev/null
rc=$?
case $rc in
  0) decide false "Skipped: nothing that ships changed between the live deploy (${live:0:7}) and ${head:0:7}; only docs, tests or workflow files." ;;
  1) decide true "Deploying: site changes between the live deploy (${live:0:7}) and ${head:0:7}." ;;
  *) decide true "Couldn't compare with the live deploy (${live:0:7}; git exit $rc), so deploying to be safe." ;;
esac
