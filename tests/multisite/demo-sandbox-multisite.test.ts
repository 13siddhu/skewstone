// Stage 8: whole-install demo sandboxes. A multisite golden (install.db, site #1, and a second site) is copied whole
// for each visitor, so each visitor has a private install: their own sign-in, roles, site list and sites.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openSiteWithInstall } from '../../server/services/install-db'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { createUser } from '../../server/services/auth'
import { ensureSandboxMultisite } from '../../server/services/demo-multisite'
import { closeDemoSandboxes, openOrMint, runInSandbox, writeGoldenChecksum, type Sandbox } from '../../server/services/demo-sandbox'
import { openInstallDb } from '../../server/services/multisite/phase1'
import { principalOnSite } from '../../server/services/multisite/principal'
import { provisionSite, sitesFor } from '../../server/services/multisite/sites'
import { useMultisite } from '../../server/services/multisite/state'
import { createSite } from '../../server/services/site'
import { SitePool } from '../../server/services/site-pool'
import { createDefaultRegistry } from '../../shared/blocks/registry'

const roots: string[] = []
afterEach(() => {
  closeDemoSandboxes()
  vi.unstubAllEnvs()
  for (const dir of roots.splice(0)) {
    spawnSync('chmod', ['-R', 'u+w', dir])
    rmSync(dir, { recursive: true, force: true })
  }
})

function multisiteGolden(): { root: string; userId: string } {
  const root = join(tmpdir(), `sb-demo-ms-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  roots.push(root)
  const golden = join(root, 'golden')
  mkdirSync(join(golden, 'media'), { recursive: true })
  mkdirSync(join(golden, 'site', 'releases', 'rel1'), { recursive: true })
  writeFileSync(join(golden, 'site', 'releases', 'rel1', 'index.html'), '<title>Riverside</title>\n')
  symlinkSync(join('releases', 'rel1'), join(golden, 'site', 'current'))
  const handle = openSiteWithInstall(join(golden, 'sitebuilder.db'), loadMigrationsFromDir())
  const registry = createDefaultRegistry()
  const siteId = createSite({ db: handle.db, registry, now: () => new Date() }, { name: 'Riverside' })
  const { user } = createUser({ db: handle.db, siteId, registry, now: () => new Date() }, { email: 'demo@example.org', name: 'Demo', role: 'admin', isOperator: true, password: 'a-long-test-password' })
  const install = handle.install
  const pool = new SitePool({ cap: 4, dataRoot: golden, migrations: loadMigrationsFromDir, install, legacy: () => null })
  provisionSite(install, pool, golden, { name: 'Lumenvale Group', slug: 'lumenvale', adminIdentityId: user.id, rootDomain: 'skewstone.com' })
  pool.closeAll()
  install.pragma('wal_checkpoint(TRUNCATE)')
  install.close()
  handle.sqlite.pragma('wal_checkpoint(TRUNCATE)')
  handle.sqlite.close()
  writeGoldenChecksum(golden)
  vi.stubEnv('SITEBUILDER_DEMO_ROOT', root)
  return { root, userId: user.id }
}

function slugsIn(sandbox: Sandbox, userId: string): string[] {
  return runInSandbox(sandbox, () => sitesFor(useMultisite()!.install, userId, true).map((s) => s.slug))
}

describe('whole-install demo sandboxes', () => {
  it('gives each visitor their own install with both sites, and the demo person is operator there', () => {
    const { userId } = multisiteGolden()
    const minted = openOrMint(null)
    if (!minted.ok) throw new Error('demo full')
    const sandbox = minted.sandbox
    const ms = ensureSandboxMultisite(sandbox)!
    expect(ms.dataRoot).toBe(sandbox.root)
    expect(ms.legacySiteId).toBe(sandbox.siteId)
    expect(slugsIn(sandbox, userId).sort()).toEqual(['lumenvale', 'riverside'])
    for (const site of ms.install.prepare('SELECT id FROM sites').all() as { id: string }[]) expect(principalOnSite(ms.install, userId, site.id)?.isOperator).toBe(true)
    // Outside a sandbox there is no process-wide install on the demo.
    expect(useMultisite()).toBeNull()
  })

  it('keeps one visitor’s sites and sign-ins away from another’s and from the golden', () => {
    const { root, userId } = multisiteGolden()
    const a = openOrMint(null)
    const b = openOrMint(null)
    if (!a.ok || !b.ok) throw new Error('demo full')
    const msA = ensureSandboxMultisite(a.sandbox)!
    ensureSandboxMultisite(b.sandbox)
    runInSandbox(a.sandbox, () => provisionSite(msA.install, msA.pool, msA.dataRoot, { name: 'Extra', slug: 'extra', adminIdentityId: userId }))
    expect(slugsIn(a.sandbox, userId)).toContain('extra')
    expect(slugsIn(b.sandbox, userId)).not.toContain('extra')
    const golden = openInstallDb(join(root, 'golden', 'install.db'))
    expect(golden.prepare("SELECT 1 FROM sites WHERE slug = 'extra'").get()).toBeUndefined()
    golden.close()
    expect(existsSync(join(a.sandbox.root, 'sites'))).toBe(true)
  })

  it('a golden without install.db gives a single-site sandbox, which gets its own install.db', () => {
    const { root } = multisiteGolden()
    rmSync(join(root, 'golden', 'install.db'))
    writeGoldenChecksum(join(root, 'golden'))
    const minted = openOrMint(null)
    if (!minted.ok) throw new Error('demo full')
    expect(ensureSandboxMultisite(minted.sandbox)).toBeNull()
    expect(existsSync(join(minted.sandbox.root, 'install.db'))).toBe(true)
    expect(runInSandbox(minted.sandbox, () => useMultisite())).toBeNull()
  })
})
