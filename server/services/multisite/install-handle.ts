// Multisite stage 6 (ADR 0025): the process's install.db handle and data root. Null unless SITEBUILDER_INSTALL_DB is
// set, so a single-site install never opens it. Tests set their own handle.
import { dirname } from 'node:path'
import type Database from 'better-sqlite3'
import { openInstallDb } from './phase1'

let handle: Database.Database | null = null
let dataRoot: string | null = null

export function setInstallHandle(next: Database.Database | null, root: string | null = null): void {
  handle = next
  dataRoot = root
}

/** The install.db handle, opened on first use when SITEBUILDER_INSTALL_DB is set. */
export function useInstall(): Database.Database | null {
  if (handle) return handle
  const path = process.env.SITEBUILDER_INSTALL_DB
  if (!path) return null
  handle = openInstallDb(path)
  dataRoot = path === ':memory:' ? '.data' : dirname(path)
  return handle
}

/** Where v2 sites live: <data>/sites/<id>. The folder that holds install.db, or SITEBUILDER_SITES_DATA_ROOT. */
export function installDataRoot(): string {
  useInstall()
  return process.env.SITEBUILDER_SITES_DATA_ROOT ?? dataRoot ?? '.data'
}
