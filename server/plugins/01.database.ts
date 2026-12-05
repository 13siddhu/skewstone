// Open the database and run migrations on start-up. Migrations ship as Nitro server assets.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openDb } from '../db/client'
import type { MigrationFile } from '../db/migrate'
import { demoMode } from '../services/demo-mode'
import { setDemoMigrations } from '../services/demo-sandbox'
import { openInstallDb } from '../services/multisite/phase1'
import { defaultInstallPath, linkInstall, syncLegacySite } from '../services/install-db'
import { revokeInstallSessionsFor } from '../services/multisite/install-sessions'
import { enableRolesFromInstall, multisiteEnabled, rolesFromInstallEnabled, setSessionsRevokedListener } from '../services/multisite/principal'
import { setMultisite } from '../services/multisite/state'
import { SitePool } from '../services/site-pool'
import { legacySiteId } from '../services/site-runtime'
import { setDbHandle, tryDefaultRuntime } from '../utils/state'

export default defineNitroPlugin(async () => {
  const storage = useStorage('assets:migrations')
  const keys = (await storage.getKeys()).filter((k) => k.endsWith('.sql'))
  const files: MigrationFile[] = []
  for (const key of keys) files.push({ name: key, sql: String(await storage.getItem(key)) })
  if (demoMode()) {
    setDemoMigrations(files)
    console.info(JSON.stringify({ level: 'info', msg: 'demo mode: migrations loaded', migrations: files.length }))
    return
  }
  const path = process.env.SITEBUILDER_DB_PATH ?? '.data/sitebuilder.db'
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const handle = openDb(path, files)
  setDbHandle(handle, path)
  console.info(JSON.stringify({ level: 'info', msg: 'database ready', path, migrations: files.length }))
  // Every install has an install.db (ADR 0021): people's access lives there. SITEBUILDER_INSTALL_DB, or next to the
  // site file. Site #1 is copied in on every start (once it exists); roles are copied only for people it lacks.
  const installPath = defaultInstallPath(path)
  const install = openInstallDb(installPath)
  linkInstall(handle.db, install)
  try {
    if (syncLegacySite(handle.sqlite, install)) console.info(JSON.stringify({ level: 'info', msg: 'install.db synced', path: installPath }))
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'install.db sync failed; the last copied state stays in force', error: err instanceof Error ? err.message : String(err) }))
  }
  // Multisite stage 3 (ADR 0025): roles from install.db memberships. Off unless SITEBUILDER_ROLES_FROM_INSTALL=1.
  if (rolesFromInstallEnabled() && path !== ':memory:') {
    const siteId = legacySiteId(handle.db)
    if (siteId) {
      enableRolesFromInstall(install, siteId)
      console.info(JSON.stringify({ level: 'info', msg: 'roles from install.db memberships (multisite stage 3)' }))
      // Multisite stage 6: several sites, one sign-in. Off unless SITEBUILDER_MULTISITE=1.
      if (multisiteEnabled()) {
        const dataRoot = process.env.SITEBUILDER_SITES_DATA_ROOT ?? dirname(installPath)
        const pool = new SitePool({
          cap: Number(process.env.SITEBUILDER_SITE_POOL_CAP ?? 32),
          dataRoot,
          install,
          migrations: () => files,
          legacy: tryDefaultRuntime,
          hasPendingJobs: (rt) => !!rt.handle.sqlite.prepare("SELECT 1 FROM jobs WHERE state IN ('queued', 'running') LIMIT 1").get(),
        })
        setMultisite({ install, pool, dataRoot, legacySiteId: siteId, rootDomain: process.env.SITEBUILDER_SITES_ROOT_DOMAIN ?? null })
        setSessionsRevokedListener((userId) => revokeInstallSessionsFor(install, userId))
        console.info(JSON.stringify({ level: 'info', msg: 'multisite on (stage 6): sessions in install.db, sites under /s/<slug>', dataRoot }))
      }
    } else {
      console.error(JSON.stringify({ level: 'error', msg: 'SITEBUILDER_ROLES_FROM_INSTALL is set but there is no site yet; roles stay in the site file' }))
    }
  }
})
