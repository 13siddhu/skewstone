// Contract step (ADR 0021 phase 7): a site's public origin, for canonical links, sitemaps, robots.txt and "see the
// live page" links. On a multisite install the authority is install.db's primary address for the site (Domains
// screen); there is no PUBLIC_HOST fallback there, so a site never publishes another site's host. A single-site
// install keeps its own settings and PUBLIC_HOST, as before.
import { eq } from 'drizzle-orm'
import { sites } from '../db/schema'
import type { ServiceCtx } from './context'
import { useMultisite } from './multisite/state'
import { siteOrigin } from './render'

/** The site's primary host, or null when it has none yet. */
export function primaryHostOf(ctx: ServiceCtx): string | null {
  const ms = useMultisite()
  if (ms) {
    const row = ms.install.prepare('SELECT primary_host FROM sites WHERE id = ?').get(ctx.siteId) as { primary_host: string | null } | undefined
    if (row) return row.primary_host?.trim() || null
  }
  return ctx.db.select({ d: sites.primaryDomain }).from(sites).where(eq(sites.id, ctx.siteId)).get()?.d?.trim() || null
}

/** `https://<primary host>`, or null. Only a single-site install falls back to PUBLIC_HOST. */
export function publicOriginOf(ctx: ServiceCtx): string | null {
  const host = primaryHostOf(ctx)
  if (host) return `https://${host}`
  return useMultisite() ? null : siteOrigin(null)
}
