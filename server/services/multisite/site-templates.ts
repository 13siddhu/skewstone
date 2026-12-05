// Multisite stage 8 (ADR 0021 phase 6, ADR 0025): site templates. A template is a provisioned site plus content, so
// the public demo's Riverside pantry becomes an ordinary site on an install, served by the same edge as any other.
//
// Provisioning runs first (slug, files, first admin, built-in address); the template content is added next and
// published, and only then is the site visible. A failure in either step discards the site and keeps a tombstone.
import type Database from 'better-sqlite3'
import type { ServiceCtx } from '../context'
import { AppError } from '../errors'
import { CORPORATE_NAME, seedCorporate } from '../demo-corporate'
import { RIVERSIDE_NAME, seedRiverside } from '../demo-riverside'
import type { SitePool } from '../site-pool'
import { v2SitePaths } from './site-paths'
import { discardSite, provisionSite } from './sites'

export const SITE_TEMPLATES = {
  riverside: { name: RIVERSIDE_NAME, description: 'The fictional Riverside Community Pantry from the public demo: five pages, photos, plugins and brand.', seed: (...a: Parameters<typeof seedRiverside>) => seedRiverside(...a) },
  lumenvale: { name: CORPORATE_NAME, description: 'Lumenvale Group, a fictional infrastructure company: home, about, services, a dated news section and contact.', seed: (...a: Parameters<typeof seedCorporate>) => seedCorporate(...a) },
} as const

export type SiteTemplateKey = keyof typeof SITE_TEMPLATES

export function isSiteTemplate(key: string): key is SiteTemplateKey {
  return Object.hasOwn(SITE_TEMPLATES, key)
}

export interface TemplateSiteInput {
  template: string
  slug: string
  name?: string
  adminIdentityId: string
  rootDomain?: string | null
  /** Where the site's "Edit this site" banner points. */
  adminUrl?: string
}

/** Create a site from a template. Returns the new site's id and slug. */
export async function provisionFromTemplate(
  install: Database.Database,
  pool: SitePool,
  dataRoot: string,
  input: TemplateSiteInput,
  opts: { now?: () => Date } = {},
): Promise<{ siteId: string; slug: string }> {
  if (!isSiteTemplate(input.template)) throw new AppError('validation_failed', `There is no site template called "${input.template}".`, [{ path: 'template', message: 'Unknown template.' }])
  const now = opts.now ?? (() => new Date())
  const meta = SITE_TEMPLATES[input.template]
  const created = provisionSite(install, pool, dataRoot, { name: input.name ?? meta.name, slug: input.slug, adminIdentityId: input.adminIdentityId, rootDomain: input.rootDomain, starterTemplates: false }, { now })
  // Keep the site out of lists and the edge until its content is published.
  install.prepare(`UPDATE sites SET status = 'provisioning' WHERE id = ?`).run(created.siteId)
  try {
    const rt = pool.get({ id: created.siteId, slug: created.slug, storageRef: 'v2', status: 'provisioning' })
    const ctx: ServiceCtx = rt.ctx(now)
    const paths = v2SitePaths(dataRoot, created.siteId)
    await meta.seed(ctx, { id: input.adminIdentityId, role: 'admin', isOperator: false }, { mediaDir: paths.media, siteRoot: paths.root, adminUrl: input.adminUrl })
    install.prepare(`UPDATE sites SET status = 'active' WHERE id = ?`).run(created.siteId)
    install
      .prepare(`INSERT INTO audit_events (at, actor_identity_id, site_id, action, detail) VALUES (?, ?, ?, 'site.template_applied', ?)`)
      .run(now().toISOString(), input.adminIdentityId, created.siteId, JSON.stringify({ template: input.template }))
    return created
  } catch (error) {
    discardSite(install, pool, dataRoot, created.siteId, created.slug, now)
    throw error
  }
}
