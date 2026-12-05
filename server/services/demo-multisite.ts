// Stage 8 (ADR 0021 phase 6, ADR 0025): whole-install demo sandboxes. A multisite golden holds install.db, site #1
// (Riverside, in the classic sandbox layout) and more sites under sites/<id>/. Each visitor's sandbox is a copy of all
// of it, so the visitor gets a private multisite install: sign-in, roles, the site switcher and every site are theirs
// alone. This opens that install for a sandbox; useMultisite() returns it while a request runs in the sandbox.
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { demoMigrationFiles, type Sandbox } from './demo-sandbox'
import type { Multisite } from './multisite/state'
import { SitePool } from './site-pool'
import { SiteRuntime } from './site-runtime'

/** Open (once) the install a sandbox carries. Returns null for a single-site sandbox. */
export function ensureSandboxMultisite(sandbox: Sandbox): Multisite | null {
  if (sandbox.multisite !== undefined) return sandbox.multisite
  // Every sandbox has an install.db; only one copied from a multisite golden holds sites beyond site #1.
  const install = sandbox.install
  if (!install.prepare("SELECT 1 FROM sites WHERE storage_ref <> 'legacy' LIMIT 1").get()) return (sandbox.multisite = null)
  const legacy = new SiteRuntime(sandbox.siteId, { db: sandbox.dbPath, media: sandbox.mediaPath, root: sandbox.sitePath }, sandbox.handle, createDefaultRegistry())
  const pool = new SitePool({
    cap: 4,
    dataRoot: sandbox.root,
    migrations: demoMigrationFiles,
    install,
    legacy: () => {
      // Site #1 uses the sandbox's own plugin registry once it is loaded.
      if (sandbox.plugins) legacy.registry = sandbox.plugins.registry
      return legacy
    },
  })
  sandbox.multisite = { install, pool, dataRoot: sandbox.root, legacySiteId: sandbox.siteId, rootDomain: process.env.SITEBUILDER_SITES_ROOT_DOMAIN ?? 'skewstone.com' }
  return sandbox.multisite
}
