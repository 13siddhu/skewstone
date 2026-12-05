// Every install has an install.db (ADR 0021), not only multisite ones: it holds people's access (identities with the
// operator flag, and a membership with a role per site). A single-site install keeps it next to its site file and
// copies site #1 into it on start; multisite stays off unless SITEBUILDER_MULTISITE=1.
//
// A site database is linked to the install.db that owns it when it is opened (start-up, a demo sandbox, the site
// pool, a script or a test), so any service context over that database finds its install with installOf(ctx).
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { openDb, type Db, type DbHandle } from '../db/client'
import type { MigrateOptions, MigrationFile } from '../db/migrate'
import { AppError } from './errors'
import { openInstallDb, syncInstallFromSite } from './multisite/phase1'

const links = new WeakMap<object, Database.Database>()

/** Record which install.db owns a site database. */
export function linkInstall(db: Db, install: Database.Database): void {
  links.set(db, install)
}

/** The install.db for a service context's site database, or null when none is linked. */
export function maybeInstallOf(ctx: { db: Db }): Database.Database | null {
  return links.get(ctx.db) ?? null
}

/** The install.db for a service context's site database. Every opened site has one. */
export function installOf(ctx: { db: Db }): Database.Database {
  const install = links.get(ctx.db)
  if (!install) throw new AppError('not_set_up', 'This site has no install database. Open it with openSiteWithInstall.')
  return install
}

/** Where install.db lives for a site file: SITEBUILDER_INSTALL_DB, or next to the site file. In memory for :memory:. */
export function defaultInstallPath(sitePath: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.SITEBUILDER_INSTALL_DB) return env.SITEBUILDER_INSTALL_DB
  if (sitePath === ':memory:') return ':memory:'
  return join(dirname(sitePath), 'install.db')
}

/**
 * Copy site #1 (the one site in a classic site file) into install.db: identities, its site row and, for people the
 * install does not know yet, their role and operator flag. Idempotent. Does nothing while the file has no site yet
 * (a fresh install before setup). Returns false when there was nothing to copy.
 */
export function syncLegacySite(siteSqlite: Database.Database, install: Database.Database, opts: { skipSessions?: boolean; now?: () => Date } = {}): boolean {
  const count = (siteSqlite.prepare('SELECT count(*) AS n FROM sites').get() as { n: number }).n
  if (count !== 1) return false
  syncInstallFromSite(siteSqlite, install, opts)
  return true
}

/**
 * Run just before migration 0013 drops `users.role` and `users.is_operator` from a classic site file: back up the site
 * file and install.db (next to them, `.pre-0013-<stamp>.bak`), then copy every role install.db lacks into it. Idempotent,
 * and install.db wins wherever it already has an answer.
 */
export function copyAccessBeforeDrop(install: Database.Database, now: () => Date = () => new Date()): (site: Database.Database) => void {
  return (site) => {
    const stamp = now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    for (const db of [site, install]) {
      if (db.name && db.name !== ':memory:' && !db.memory) db.exec(`VACUUM INTO '${db.name.replace(/'/g, "''")}.pre-0013-${stamp}.bak'`)
    }
    if (!syncLegacySite(site, install, { skipSessions: true, now })) {
      throw new Error('Cannot move roles to install.db: the site file does not hold exactly one site.')
    }
  }
}

/** Migration options for a site file whose install.db is `install`. */
export function migrateWithInstall(install: Database.Database): MigrateOptions {
  return { beforeAccessDrop: copyAccessBeforeDrop(install) }
}

/**
 * Open a classic site file (site #1, a demo sandbox, a script's database) together with its install.db, run the
 * site migrations (copying roles to install.db before they are dropped), copy the site into install.db, and link the
 * two. The caller owns both handles.
 */
export function openSiteWithInstall(
  sitePath: string,
  migrations: MigrationFile[],
  opts: { installPath?: string; install?: Database.Database; skipSessions?: boolean } = {},
): DbHandle & { install: Database.Database; installPath: string } {
  const installPath = opts.installPath ?? defaultInstallPath(sitePath)
  const install = opts.install ?? openInstallDb(installPath)
  const handle = openDb(sitePath, migrations, migrateWithInstall(install))
  syncLegacySite(handle.sqlite, install, { skipSessions: opts.skipSessions })
  linkInstall(handle.db, install)
  return { ...handle, install, installPath }
}

/** True when a file exists at the install path (a memory database never does). */
export function installFileExists(path: string): boolean {
  return path !== ':memory:' && existsSync(path)
}
