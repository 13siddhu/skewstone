// Multisite stage 2 (ADR 0025, ADR 0021 "SiteRuntime"): the only place that opens a site database or turns a site
// into a service context. One runtime is one site: its paths, database handle and block registry. Stage 2 still has
// a site file's one site, resolved with siteIdOfFile, and that site's paths.
import type { Db, DbHandle } from '../db/client'
import { createDefaultRegistry, type BlockRegistry } from '../../shared/blocks/registry'
import type { ServiceCtx } from './context'
import { AppError } from './errors'
import { legacySitePaths, type SitePaths } from './multisite/site-paths'
import { sites } from '../db/schema'

/**
 * The id of the one site a site database holds, or null before setup. A site file never holds two sites (multisite
 * keeps one file per site, ADR 0021), so a second row is an error rather than a silent pick.
 */
export function siteIdOfFile(db: Db): string | null {
  const rows = db.select({ id: sites.id }).from(sites).limit(2).all()
  if (rows.length > 1) throw new AppError('invalid_state', 'This site database holds more than one site.')
  return rows[0]?.id ?? null
}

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
  const siteId = siteIdOfFile(handle.db)
  if (!siteId) return null
  return new SiteRuntime(siteId, legacySitePaths(dbFile), handle, registry)
}

/** Open a site database at `paths.db` and return a runtime. Used by tests and, later, the site pool. */
export function openSiteRuntime(
  paths: SitePaths,
  handle: DbHandle,
  opts: { siteId?: string; registry?: BlockRegistry } = {},
): SiteRuntime {
  const siteId = opts.siteId ?? siteIdOfFile(handle.db)
  if (!siteId) throw new AppError('not_set_up', 'This builder has not been set up yet. Run the seed or setup script.')
  return new SiteRuntime(siteId, paths, handle, opts.registry ?? createDefaultRegistry())
}

/** The id of the one site in this database, or null if the install has not been set up yet. */
export function legacySiteId(db: Db): string | null {
  return siteIdOfFile(db)
}
