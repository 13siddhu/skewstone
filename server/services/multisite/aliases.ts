// Multisite contract step (ADR 0021 phase 7, ADR 0025 stage 8): the agent gateway's un-prefixed URLs
// (`/agent/mcp`, `/agent/v1/…`) stop meaning "site #1". A connector names its site: `/agent/s/<slug>/mcp`.
// Taken only after a release of soak time; not reversible in place for connectors that still use the old URL.
const UNPREFIXED_AGENT = /^\/agent\/(mcp|v1)(\/|\?|$)/

/** The refusal for an un-prefixed agent URL on a multisite install, or null when the request may go on. */
export function unprefixedAgentRefusal(path: string, opts: { multisite: boolean; siteRouted: boolean; legacySlug: string | null }): { status: 410; body: { error: { code: 'gone'; message: string } } } | null {
  if (!opts.multisite || opts.siteRouted) return null
  const m = UNPREFIXED_AGENT.exec(path)
  if (!m) return null
  const where = opts.legacySlug ? `/agent/s/${opts.legacySlug}/${m[1]}` : `/agent/s/<site>/${m[1]}`
  return { status: 410, body: { error: { code: 'gone', message: `This address now needs the site in it. Use ${where} instead.` } } }
}
