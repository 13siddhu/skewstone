// Multisite stage 6 (ADR 0025): process-wide multisite wiring, set once at start-up when SITEBUILDER_MULTISITE=1.
// Null on a single-site install, so every multisite path is skipped there.
import type Database from 'better-sqlite3'
import type { SitePool } from '../site-pool'

export interface Multisite {
  install: Database.Database
  pool: SitePool
  dataRoot: string
  legacySiteId: string
  /** The built-in root for `<slug>.<root>` addresses (SITEBUILDER_SITES_ROOT_DOMAIN), if any. */
  rootDomain: string | null
}

let current: Multisite | null = null

export function setMultisite(next: Multisite | null): void {
  current?.pool.closeAll()
  current = next
}

export function useMultisite(): Multisite | null {
  return current
}
