#!/usr/bin/env tsx
// Multisite stage 7 (ADR 0025): site tools for an install with install.db.
//
//   npx tsx scripts/site.ts import --from <dir> --slug <slug> [--name <name>] [--source-key-file <file>]
//
// <dir> is a COPY of a standalone install's data: data/sitebuilder.db (or sitebuilder.db), media/ and site/. Never point
// it at a live directory. This install's paths and key come from the usual env (SITEBUILDER_INSTALL_DB,
// SITEBUILDER_SECRET_KEY, SITEBUILDER_SITES_DATA_ROOT, SITEBUILDER_SITES_ROOT_DOMAIN). The source key, needed only if
// the source stores secrets, is read from --source-key-file or SITEBUILDER_SOURCE_SECRET_KEY and never printed.
// Prints a JSON summary (counts and ids, no secrets). Re-running for the same source or slug is refused.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { secretKeyFromEnv } from '../server/services/auth'
import { importSite } from '../server/services/multisite/import'
import { openInstallDb } from '../server/services/multisite/phase1'
import { SitePool } from '../server/services/site-pool'

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const [cmd] = process.argv.slice(2)
const from = arg('--from')
const slug = arg('--slug')
const installPath = process.env.SITEBUILDER_INSTALL_DB
if (cmd !== 'import' || !from || !slug || !installPath) {
  console.log('Usage: SITEBUILDER_INSTALL_DB=… npx tsx scripts/site.ts import --from <copy dir> --slug <slug> [--name <name>] [--source-key-file <file>]')
  process.exit(cmd === 'import' ? 1 : 0)
}
const db = [join(from, 'data', 'sitebuilder.db'), join(from, 'sitebuilder.db')].find((p) => existsSync(p))
if (!db) throw new Error(`No sitebuilder.db under ${from} (looked in data/ and the top level).`)
const keyText = arg('--source-key-file') ? readFileSync(arg('--source-key-file')!, 'utf8').trim() : process.env.SITEBUILDER_SOURCE_SECRET_KEY
const sourceKey = keyText ? secretKeyFromEnv(keyText) : null
const targetKey = process.env.SITEBUILDER_SECRET_KEY ? secretKeyFromEnv(process.env.SITEBUILDER_SECRET_KEY) : null
const dataRoot = process.env.SITEBUILDER_SITES_DATA_ROOT ?? dirname(installPath)
const install = openInstallDb(installPath)
const pool = new SitePool({ cap: 4, dataRoot, migrations: loadMigrationsFromDir, legacy: () => null })
try {
  const r = importSite(install, pool, dataRoot, {
    from: { db, media: join(from, 'media'), site: join(from, 'site') },
    slug,
    name: arg('--name'),
    sourceKey,
    targetKey,
    rootDomain: process.env.SITEBUILDER_SITES_ROOT_DOMAIN ?? null,
  })
  console.log(JSON.stringify({ siteId: r.siteId, slug: r.slug, sourceSiteId: r.sourceSiteId, siteIdRewritten: r.siteIdRewritten, people: r.people, secrets: r.secrets, agentTokens: r.agentTokens, idsRewritten: Object.keys(r.idMap).length }))
} finally {
  pool.closeAll()
  install.close()
}
