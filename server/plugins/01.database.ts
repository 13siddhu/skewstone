// Open the database and run migrations on start-up. Migrations ship as Nitro server assets.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openDb } from '../db/client'
import type { MigrationFile } from '../db/migrate'
import { demoMode } from '../services/demo-mode'
import { setDemoMigrations } from '../services/demo-sandbox'
import { openInstallDb, syncInstallDbAtBoot } from '../services/multisite/phase1'
import { enableRolesFromInstall, rolesFromInstallEnabled } from '../services/multisite/principal'
import { legacySiteId } from '../services/site-runtime'
import { setDbHandle } from '../utils/state'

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
  // Multisite phase 1 (ADR 0021): copy the site into install.db when SITEBUILDER_INSTALL_DB is set. Off by default.
  syncInstallDbAtBoot(path)
  // Multisite stage 3 (ADR 0025): roles from install.db memberships. Off unless SITEBUILDER_ROLES_FROM_INSTALL=1.
  if (rolesFromInstallEnabled() && path !== ':memory:') {
    const siteId = legacySiteId(handle.db)
    if (siteId) {
      enableRolesFromInstall(openInstallDb(process.env.SITEBUILDER_INSTALL_DB!), siteId)
      console.info(JSON.stringify({ level: 'info', msg: 'roles from install.db memberships (multisite stage 3)' }))
    } else {
      console.error(JSON.stringify({ level: 'error', msg: 'SITEBUILDER_ROLES_FROM_INSTALL is set but there is no site yet; roles stay in the site file' }))
    }
  }
})
