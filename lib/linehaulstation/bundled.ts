import 'server-only'
// Each station's shortlist page and legal drafts, bundled as strings by the webpack
// rule in next.config.ts (it covers every .html and .md under lib/linehaulstation).
// `server-only` makes any attempt to import this into browser code a build error,
// and scripts/check-linehaulstation-bundle.mjs confirms no page text reached a
// public script chunk.
import wmPage from './shortlist.html'
import wmTerms from './legal/TERMS.md'
import wmPrivacy from './legal/PRIVACY.md'
import sdhPage from './securedrophook/shortlist.html'
import sdhTerms from './securedrophook/legal/TERMS.md'
import sdhPrivacy from './securedrophook/legal/PRIVACY.md'
import type { StationKey } from './stations'

export const PAGES: Record<StationKey, string> = {
  linehaulstation: wmPage,
  securedrophook: sdhPage,
}

export const LEGAL_SOURCES: Record<StationKey, { terms: string; privacy: string }> = {
  linehaulstation: { terms: wmTerms, privacy: wmPrivacy },
  securedrophook: { terms: sdhTerms, privacy: sdhPrivacy },
}
