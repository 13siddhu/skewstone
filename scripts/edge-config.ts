#!/usr/bin/env tsx
// Multisite stage 5 (ADR 0025): write edge/sites.conf from install.db (one nginx server block per site with live
// domains, an empty 404 for unknown hosts). Writes only when the text changes; prints whether it did. Not wired into
// the shipped nginx config; an install opts in by including the file. Legacy site #1 is left out unless --include-legacy.
//
//   npx tsx scripts/edge-config.ts --install /var/lib/sitebuilder/data/install.db --out /var/lib/sitebuilder/data/edge --sites-root /var/lib/sitebuilder/sites
import { mkdirSync } from 'node:fs'
import { openInstallDb } from '../server/services/multisite/phase1'
import { writeEdgeConfig } from '../server/services/multisite/edge'

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const installPath = arg('--install') ?? process.env.SITEBUILDER_INSTALL_DB
const out = arg('--out')
const sitesRoot = arg('--sites-root') ?? '/var/lib/sitebuilder/sites'
if (!installPath || !out || process.argv.includes('--help')) {
  console.log('Usage: edge-config.ts --install install.db --out <dir> [--sites-root /var/lib/sitebuilder/sites] [--include-legacy]')
  process.exit(installPath && out ? 0 : 1)
}
mkdirSync(out, { recursive: true })
const install = openInstallDb(installPath)
try {
  const wrote = writeEdgeConfig(install, out, { sitesRoot, includeLegacy: process.argv.includes('--include-legacy') })
  console.log(JSON.stringify({ wrote, path: `${out}/sites.conf` }))
} finally {
  install.close()
}
