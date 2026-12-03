// Multisite stage 2 (ADR 0025, ADR 0021 "SiteRuntime"): the only place that opens a site database or turns a site
// into a service context. One runtime is one site: its paths, database handle and block registry. Stage 2 still has
// only site #1, resolved with getOnlySite (the legacy default) and today's paths (`storage_ref = legacy`).
import type { Db, DbHandle } from '../db/client'
import { createDefaultRegistry, type BlockRegistry } from '../../shared/blocks/registry'
import type { ServiceCtx } from './context'
import { AppError } from './errors'
import { legacySitePaths, type SitePaths } from './multisite/site-paths'
import { getOnlySite } from './site'

export class SiteRuntime {
  constructor(
    readonly siteId: string,
    readonly paths: SitePaths,
    readonly handle: DbHandle,
    public registry: BlockRegistry,
  ) {}

  ctx(now: () => Date = () => new Date()): ServiceCtx {
    return { db: this.handle.db, siteId: this.siteId, registry: this.registry, now, paths: this.paths }
  }
}

/** Build a runtime over an already-open handle, for the one site in that file (legacy default). Null if none yet. */
export function runtimeFromHandle(handle: DbHandle, dbFile: string, registry: BlockRegistry = createDefaultRegistry()): SiteRuntime | null {
  const site = getOnlySite(handle.db)
  if (!site) return null
  return new SiteRuntime(site.id, legacySitePaths(dbFile), handle, registry)
}

/** Open a site database at `paths.db` and return a runtime. Used by tests and, later, the site pool. */
export function openSiteRuntime(
  paths: SitePaths,
  handle: DbHandle,
  opts: { siteId?: string; registry?: BlockRegistry } = {},
): SiteRuntime {
  const siteId = opts.siteId ?? getOnlySite(handle.db)?.id
  if (!siteId) throw new AppError('not_set_up', 'This builder has not been set up yet. Run the seed or setup script.')
  return new SiteRuntime(siteId, paths, handle, opts.registry ?? createDefaultRegistry())
}

/** The id of the one site in this database, or null if the install has not been set up yet. */
export function legacySiteId(db: Db): string | null {
  return getOnlySite(db)?.id ?? null
}
