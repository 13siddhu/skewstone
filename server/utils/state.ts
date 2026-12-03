// Process-wide default site runtime and service context for Nitro routes.
// In demo mode the handle and paths come from the visitor's sandbox (AsyncLocalStorage).
import type { H3Event } from 'h3'
import type { DbHandle } from '../db/client'
import { createDefaultRegistry, type BlockRegistry } from '../../shared/blocks/registry'
import type { ServiceCtx } from '../services/context'
import { demoMode } from '../services/demo-mode'
import { currentSandbox } from '../services/demo-sandbox'
import { AppError } from '../services/errors'
import { legacySitePaths } from '../services/multisite/site-paths'
import { runtimeFromHandle, type SiteRuntime } from '../services/site-runtime'

let handle: DbHandle | null = null
let defaultRuntime: SiteRuntime | null = null
let registry: BlockRegistry = createDefaultRegistry()
let path = ':memory:'

export function setDbHandle(h: DbHandle, dbFile: string) {
  handle = h
  path = dbFile
  defaultRuntime = null
}

/** The legacy default site (#1) runtime, or null if the database is not open or has no site yet. */
export function tryDefaultRuntime(): SiteRuntime | null {
  if (defaultRuntime) return defaultRuntime
  if (!handle) return null
  const rt = runtimeFromHandle(handle, path, registry)
  if (rt) defaultRuntime = rt
  return rt
}

function requireDefaultRuntime(): SiteRuntime {
  if (demoMode()) throw new AppError('not_set_up', 'The database is not open yet.')
  const rt = tryDefaultRuntime()
  if (!rt) {
    if (!handle) throw new AppError('not_set_up', 'The database is not open yet.')
    throw new AppError('not_set_up', 'This builder has not been set up yet. Run the seed or setup script.')
  }
  return rt
}

export function dbPath(): string {
  const sandbox = currentSandbox()
  if (sandbox) return sandbox.dbPath
  if (demoMode()) throw new AppError('not_set_up', 'Demo mode has no process-wide database.')
  return path
}

/** Where uploaded images and renditions live. Default: a "media" folder next to the database. */
export function mediaDir(ctx?: { paths?: { media: string } }): string {
  // A request for another site (multisite stage 6) carries that site's paths on its service context.
  if (ctx?.paths) return ctx.paths.media
  const sandbox = currentSandbox()
  if (sandbox) return sandbox.mediaPath
  if (demoMode()) throw new AppError('not_set_up', 'Demo mode has no process-wide media directory.')
  return (defaultRuntime?.paths ?? legacySitePaths(path)).media
}

/** Site root: `releases/` and the `current` symlink live here, next to the database by default. */
export function siteRoot(): string {
  const sandbox = currentSandbox()
  if (sandbox) return sandbox.sitePath
  if (demoMode()) throw new AppError('not_set_up', 'Demo mode has no process-wide site directory.')
  return (defaultRuntime?.paths ?? legacySitePaths(path)).root
}

/** Set a site's registry. Without a site id, or for the default site, it is also the process default (site #1). */
export function setBlockRegistry(next: BlockRegistry, siteId?: string) {
  if (siteId && defaultRuntime && siteId !== defaultRuntime.siteId) return
  registry = next
  if (defaultRuntime) defaultRuntime.registry = next
}

export function getBlockRegistry(): BlockRegistry {
  const sandbox = currentSandbox()
  if (sandbox?.plugins) return sandbox.plugins.registry
  return defaultRuntime?.registry ?? registry
}

export function getDbHandle(): DbHandle {
  const sandbox = currentSandbox()
  if (sandbox) return sandbox.handle
  if (demoMode()) throw new AppError('not_set_up', 'The database is not open yet.')
  if (!handle) throw new AppError('not_set_up', 'The database is not open yet.')
  return handle
}

/** Service context for the site on this request, or the legacy default site (ADR 0025 stage 2). */
export function useServiceCtx(event?: H3Event): ServiceCtx {
  const fromEvent = event?.context.site as SiteRuntime | undefined
  if (fromEvent) return fromEvent.ctx()
  const sandbox = currentSandbox()
  if (sandbox) return { db: sandbox.handle.db, siteId: sandbox.siteId, registry: getBlockRegistry(), now: () => new Date() }
  return requireDefaultRuntime().ctx()
}
