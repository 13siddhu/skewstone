// Multisite stage 6 (ADR 0021 Q1, resolved 3 Dec 2026): the builder shows another site at /s/<slug>/… and calls its
// API at /api/v1/s/<slug>/…. Site #1 keeps the plain paths. Sign-in and the demo checks are never site-scoped.
const SITE_PATH = /^\/s\/([a-z0-9-]{1,48})(?=\/|$)/
const GLOBAL_API = /^\/(auth\/(login|logout|invite|password)|demo\/|sites$)/

export function currentSiteSlug(pathname?: string): string | null {
  const path = pathname ?? (typeof window === 'undefined' ? '' : window.location.pathname)
  return SITE_PATH.exec(path)?.[1] ?? null
}

/** The API prefix for `path` (which starts with "/"), on the site the page is showing. */
export function apiBase(path = '', pathname?: string): string {
  const slug = currentSiteSlug(pathname)
  return slug && !GLOBAL_API.test(path) ? `/api/v1/s/${slug}` : '/api/v1'
}

/** A builder path without its /s/<slug> prefix, for comparing against plain routes. */
export function stripSite(path: string): string {
  return path.replace(SITE_PATH, '') || '/'
}
