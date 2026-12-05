// Multisite stage 7 acceptance (ADR 0025): import a standalone install as a v2 site. Content hashes identically once
// ids are mapped; secrets decrypt with the new key; a token from the old install works on the new site; people with an
// account here keep it (and its password); re-running is refused.
import { createHash } from 'node:crypto'
import { mkdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { authenticateAgent, createAgentToken } from '../../server/services/agent/tokens'
import { getSecret, setSecret } from '../../server/services/auth'
import { importSite } from '../../server/services/multisite/import'
import { checkInstallLogin } from '../../server/services/multisite/install-sessions'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { enableRolesFromInstall, principalOnSite, setPrincipalSource } from '../../server/services/multisite/principal'
import { SitePool } from '../../server/services/site-pool'
import { SiteRuntime } from '../../server/services/site-runtime'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { PASSWORD, singleSiteFixture, type SiteFixture } from './fixture'

const KEY_OLD = Buffer.alloc(32, 1)
const KEY_NEW = Buffer.alloc(32, 2)
let target: SiteFixture
let source: SiteFixture
let install: ReturnType<typeof openInstallDb>
let pool: SitePool

beforeEach(() => {
  target = singleSiteFixture()
  source = singleSiteFixture({ primaryDomain: 'skewstone.example' })
  install = openInstallDb(join(target.dir, 'install.db'))
  linkInstall(target.handle.db, install)
  syncInstallFromSite(target.handle.sqlite, install)
  const legacy = new SiteRuntime(target.ctx.siteId, { root: target.dir, db: target.path, media: join(target.dir, 'media') }, target.handle, createDefaultRegistry())
  pool = new SitePool({ cap: 8, dataRoot: target.dir, migrations: loadMigrationsFromDir, install, legacy: () => legacy })
  enableRolesFromInstall(install, target.ctx.siteId)
})

afterEach(() => {
  setPrincipalSource(null)
  pool.closeAll()
  install.close()
  target.close()
  source.close()
})

/** Every row of every content table, with ids mapped, so a source dump and an imported dump can be compared. */
function tableHashes(path: string, idMap: Record<string, string> = {}): Record<string, string> {
  const db = new Database(path, { readonly: true })
  const skip = new Set(['__migrations', 'sessions', 'auth_tokens', 'secrets', 'users', 'agent_tokens', 'jobs'])
  const out: Record<string, string> = {}
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]) {
    if (skip.has(name)) continue
    let text = JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all())
    for (const [from, to] of Object.entries(idMap)) text = text.split(from).join(to)
    out[name] = createHash('sha256').update(text).digest('hex')
  }
  db.close()
  return out
}

function sourceDir() {
  setSecret(source.ctx, KEY_OLD, 'cloudflare_token', 'cf-secret-value', source.people.admin.id)
  const admin = { id: source.people.admin.id, role: 'admin' as const, isOperator: false }
  const token = createAgentToken(source.ctx, admin, { name: 'Old bot', access: 'draft' } as never).secret as string
  const site = join(source.dir, 'site')
  mkdirSync(join(site, 'releases', 'rel_1'), { recursive: true })
  writeFileSync(join(site, 'releases', 'rel_1', 'index.html'), '<h1>Skewstone</h1>')
  symlinkSync('/var/lib/sitebuilder/site/releases/rel_1', join(site, 'current'))
  mkdirSync(join(source.dir, 'media', 'renditions'), { recursive: true })
  writeFileSync(join(source.dir, 'media', 'renditions', 'a.webp'), 'img')
  source.handle.sqlite.pragma('wal_checkpoint(TRUNCATE)')
  return { token, from: { db: source.path, media: join(source.dir, 'media'), site } }
}

describe('stage 7: import a standalone install', () => {
  it('imports content, people, secrets, tokens, media and releases', () => {
    const { token, from } = sourceDir()
    const before = tableHashes(source.path)
    const r = importSite(install, pool, target.dir, { from, slug: 'skewstone', sourceKey: KEY_OLD, targetKey: KEY_NEW, rootDomain: 'skewstone.com' })
    expect(r.slug).toBe('skewstone')
    // Same emails as site #1: everyone merges into the existing accounts.
    expect(r.people.created).toBe(0)
    expect(r.people.merged).toBeGreaterThan(3)
    const rt = pool.get({ id: r.siteId, slug: 'skewstone', storageRef: 'v2', status: 'active' })
    const after = tableHashes(rt.paths.db)
    const expected = tableHashes(source.path, r.idMap)
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    for (const t of Object.keys(after)) expect([t, after[t]]).toEqual([t, expected[t]])

    const ctx = rt.ctx()
    expect(getSecret(ctx, KEY_NEW, 'cloudflare_token')).toBe('cf-secret-value')
    expect(() => getSecret(ctx, KEY_OLD, 'cloudflare_token')).toThrow()
    const agent = authenticateAgent(ctx, token, null)
    expect(agent.actor.id).toBe(target.people.admin.id)
    expect(agent.actor.role).toBe('admin')

    expect(checkInstallLogin(install, target.people.admin.email, PASSWORD)?.id).toBe(target.people.admin.id)
    expect(principalOnSite(install, target.people.editor.id, r.siteId)?.role).toBe('editor')
    expect(principalOnSite(install, target.people.gone.id, r.siteId)).toBeNull()
    expect(readlinkSync(join(rt.paths.root, 'current'))).toBe(join('releases', 'rel_1'))
    expect(install.prepare("SELECT hostname FROM domains WHERE site_id = ?").get(r.siteId)).toEqual({ hostname: 'skewstone.skewstone.com' })
  })

  it('creates accounts for new people, without making anyone a platform operator', () => {
    install.prepare("UPDATE identities SET email = 'someone-else@host.example' WHERE email = 'noc@host.example'").run()
    install.prepare("UPDATE identities SET email = 'k2@example.org' WHERE email = 'kate@example.org'").run()
    const { from } = sourceDir()
    const r = importSite(install, pool, target.dir, { from, slug: 'skewstone', sourceKey: KEY_OLD, targetKey: KEY_NEW })
    expect(r.people.created).toBe(2)
    expect(r.people.operatorsNotPromoted).toBe(1)
    const kate = checkInstallLogin(install, 'kate@example.org', PASSWORD)!
    expect(principalOnSite(install, kate.id, r.siteId)?.role).toBe('publisher')
    expect(principalOnSite(install, kate.id, target.ctx.siteId)).toBeNull()
    const noc = install.prepare("SELECT id, platform_operator FROM identities WHERE email = 'noc@host.example'").get() as { id: string; platform_operator: number }
    expect(noc.platform_operator).toBe(0)
    expect(principalOnSite(install, noc.id, r.siteId)?.role).toBe('admin')
  })

  it('refuses to run twice, and refuses secrets without the keys (leaving nothing behind)', () => {
    const { from } = sourceDir()
    expect(() => importSite(install, pool, target.dir, { from, slug: 'skewstone' })).toThrow(/secret key/)
    expect(install.prepare("SELECT count(*) AS n FROM sites WHERE slug = 'skewstone'").get()).toEqual({ n: 0 })
    importSite(install, pool, target.dir, { from, slug: 'skewstone', sourceKey: KEY_OLD, targetKey: KEY_NEW })
    expect(() => importSite(install, pool, target.dir, { from, slug: 'skewstone', sourceKey: KEY_OLD, targetKey: KEY_NEW })).toThrow(/already exists/)
    expect(() => importSite(install, pool, target.dir, { from, slug: 'skewstone-2', sourceKey: KEY_OLD, targetKey: KEY_NEW })).toThrow(/already imported/)
  })
})
