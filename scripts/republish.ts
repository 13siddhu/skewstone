#!/usr/bin/env tsx
// Re-render every live page from its live version into a new release (no drafts, no approvals change).
// Use after deploying a renderer fix so the public site picks it up.
//
//   SITEBUILDER_DB_PATH=... SITEBUILDER_SITE_ROOT=... npx tsx scripts/republish.ts
import { dirname } from 'node:path'
import { openSiteWithInstall } from '../server/services/install-db'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { sites } from '../server/db/schema'
import { rebuildPublishedSite } from '../server/services/publish'
import { createFileReleaseWriter } from '../server/services/release'
import { syncEnabledPlugins } from '../server/services/plugins/load'
import type { ServiceCtx } from '../server/services/context'

const dbPath = process.env.SITEBUILDER_DB_PATH ?? '.data/sitebuilder.db'
const siteRoot = process.env.SITEBUILDER_SITE_ROOT ?? dirname(dbPath)
const { db } = openSiteWithInstall(dbPath, loadMigrationsFromDir())
const site = db.select().from(sites).get()
if (!site) {
  console.error('No site in this database.')
  process.exit(1)
}
// Enabled plugins first (as the server does on boot), or plugin sections render as missing.
const registry = await syncEnabledPlugins(db, site.id, new Date())
const ctx: ServiceCtx = { db, siteId: site.id, registry, now: () => new Date() }
const rebuilt = await rebuildPublishedSite(ctx, createFileReleaseWriter(siteRoot))
console.log(`Re-rendered ${rebuilt.pages} live pages as ${rebuilt.releaseId}.`)
