#!/usr/bin/env tsx
// Multisite phase 1 (ADR 0021): copy the single site into install.db. Reads the site database only; safe to run
// again (a second run with no change in the site writes nothing). Nothing reads install.db until phase 2.
//
//   npx tsx scripts/install-db.ts --site /var/lib/sitebuilder/data/sitebuilder.db --install /var/lib/sitebuilder/data/install.db
import Database from 'better-sqlite3'
import { openInstallDb, syncInstallFromSite } from '../server/services/multisite/phase1'

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const sitePath = arg('--site') ?? process.env.SITEBUILDER_DB_PATH ?? '.data/sitebuilder.db'
const installPath = arg('--install') ?? process.env.SITEBUILDER_INSTALL_DB
if (!installPath || process.argv.includes('--help')) {
  console.log('Usage: install-db.ts [--site sitebuilder.db] --install install.db   (or set SITEBUILDER_INSTALL_DB)')
  process.exit(installPath ? 0 : 1)
}
const site = new Database(sitePath, { readonly: true, fileMustExist: true })
site.pragma('busy_timeout = 5000')
const install = openInstallDb(installPath)
try {
  const result = syncInstallFromSite(site, install)
  console.log(JSON.stringify({ site: result.siteId, changed: result.changed, notes: result.notes }, null, 2))
} finally {
  install.close()
  site.close()
}
