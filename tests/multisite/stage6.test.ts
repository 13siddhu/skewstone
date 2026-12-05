// Multisite stage 6 (ADR 0025): provisioning, one sign-in across sites, /api/v1/s/<slug> routing, tokens, the worker
// across sites, separate release trees and per-site backups. Gates 3, 4, 6, 7, 9, 10 and 11 of docs/multisite-scoping.md.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createEvent, type H3Event } from 'h3'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { revokeAllSessions } from '../../server/services/auth'
import { authenticateAgent, createAgentToken, setAgentsPaused } from '../../server/services/agent/tokens'
import { applyRestoredFiles, createBackupArchive, decryptBackupArchive, resolveBackupStore } from '../../server/services/backup'
import { enqueueJob, type JobHandlers } from '../../server/services/jobs'
import { checkInstallLogin, createInstallSession, installSessionIdentity } from '../../server/services/multisite/install-sessions'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { enableRolesFromInstall, setPrincipalSource, setSessionsRevokedListener } from '../../server/services/multisite/principal'
import { addMember, provisionSite, sitesFor, sweepStuckProvisioning } from '../../server/services/multisite/sites'
import { setMultisite } from '../../server/services/multisite/state'
import { routeSiteRequest } from '../../server/services/multisite/route'
import { revokeInstallSessionsFor } from '../../server/services/multisite/install-sessions'
import { rebuildPublishedSite } from '../../server/services/publish'
import { createFileReleaseWriter, readCurrentReleaseId } from '../../server/services/release'
import { SitePool } from '../../server/services/site-pool'
import { SiteRuntime } from '../../server/services/site-runtime'
import { createSite } from '../../server/services/site'
import { mediaDir, setDbHandle } from '../../server/utils/state'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { PASSWORD, singleSiteFixture, type SiteFixture } from './fixture'

type Handler = (event: H3Event) => unknown
let siteMw: Handler
let authMw: Handler
let drainOtherSites: typeof import('../../server/services/worker-handlers').drainOtherSites

beforeAll(async () => {
  siteMw = (await import('../../server/middleware/01.site')).default as Handler
  authMw = (await import('../../server/middleware/api-auth')).default as Handler
  drainOtherSites = (await import('../../server/services/worker-handlers')).drainOtherSites
})

const ORIGIN = 'https://builder.example'
let f: SiteFixture
let install: ReturnType<typeof openInstallDb>
let pool: SitePool
let legacy: SiteRuntime
const env = { ...process.env }

beforeEach(() => {
  f = singleSiteFixture()
  install = openInstallDb(join(f.dir, 'install.db'))
  linkInstall(f.handle.db, install)
  syncInstallFromSite(f.handle.sqlite, install)
  Object.assign(process.env, { SITEBUILDER_INSTALL_DB: join(f.dir, 'install.db'), SITEBUILDER_ROLES_FROM_INSTALL: '1', SITEBUILDER_MULTISITE: '1', SITEBUILDER_ORIGIN: ORIGIN })
  setDbHandle(f.handle, f.path)
  legacy = new SiteRuntime(f.ctx.siteId, { root: f.dir, db: f.path, media: join(f.dir, 'media'), releases: join(f.dir, 'releases'), current: join(f.dir, 'current') } as never, f.handle, createDefaultRegistry())
  pool = new SitePool({ cap: 8, dataRoot: f.dir, migrations: loadMigrationsFromDir, install, legacy: () => legacy })
  enableRolesFromInstall(install, f.ctx.siteId)
  setMultisite({ install, pool, dataRoot: f.dir, legacySiteId: f.ctx.siteId, rootDomain: 'skewstone.com' })
  setSessionsRevokedListener((id) => revokeInstallSessionsFor(install, id))
})

afterEach(() => {
  setMultisite(null)
  setPrincipalSource(null)
  setSessionsRevokedListener(null)
  install.close()
  f.close()
  process.env = { ...env }
})

const provision = (slug: string) => provisionSite(install, pool, f.dir, { name: `Site ${slug}`, slug, adminIdentityId: f.people.host.id, rootDomain: 'skewstone.com' })

function request(path: string, opts: { token?: string; method?: string; origin?: string } = {}) {
  const headers: Record<string, string> = {}
  if (opts.token) headers.cookie = `sb_session=${opts.token}`
  if (opts.origin) headers.origin = opts.origin
  const res = { statusCode: 200 } as ServerResponse
  const event = createEvent({ headers, url: path, method: opts.method ?? 'GET', socket: {} } as unknown as IncomingMessage, res)
  routeSiteRequest(event)
  const body = siteMw(event) ?? authMw(event)
  return { event, body, status: res.statusCode, site: (event.context.site as SiteRuntime | undefined)?.siteId, actor: event.context.actor as { role: string } | undefined }
}

describe('provisioning (gate 3)', () => {
  it('creates a v2 site with its own file, starter page types, first admin and built-in address', () => {
    const { siteId, slug } = provision('harbour')
    expect(slug).toBe('harbour')
    const row = install.prepare('SELECT status, storage_ref FROM sites WHERE id = ?').get(siteId) as { status: string; storage_ref: string }
    expect(row).toEqual({ status: 'active', storage_ref: 'v2' })
    expect(existsSync(join(f.dir, 'sites', siteId, 'site.db'))).toBe(true)
    const rt = pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' })
    expect(rt.handle.sqlite.prepare('SELECT id FROM sites').all()).toEqual([{ id: siteId }])
    expect((rt.handle.sqlite.prepare('SELECT count(*) AS n FROM templates').get() as { n: number }).n).toBeGreaterThan(0)
    expect(install.prepare('SELECT role FROM memberships WHERE site_id = ? AND identity_id = ?').get(siteId, f.people.host.id)).toEqual({ role: 'admin' })
    expect(install.prepare("SELECT hostname FROM domains WHERE site_id = ? AND status = 'active'").get(siteId)).toEqual({ hostname: 'harbour.skewstone.com' })
    // Site #1's file is untouched.
    expect(f.handle.sqlite.prepare('SELECT count(*) AS n FROM sites').get()).toEqual({ n: 1 })
  })

  it('refuses reserved, taken and tombstoned slugs, and sweeps a site stuck in provisioning', () => {
    expect(() => provision('api')).toThrow(/reserved/)
    provision('harbour')
    expect(() => provision('harbour')).toThrow(/taken/)
    install.prepare("INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES ('site_stuck00', 'stuck', 'Stuck', 'provisioning', 'v2', '2026-01-01T00:00:00Z')").run()
    expect(sweepStuckProvisioning(install, pool, f.dir)).toEqual(['site_stuck00'])
    expect(() => provision('stuck')).toThrow(/held back/)
  })
})

describe('one sign-in across sites (gates 4 and 11)', () => {
  it('one session acts on each site with that site role; a non-member gets 404; unknown slugs 404', () => {
    const { siteId } = provision('harbour')
    addMember(install, pool, siteId, f.people.editor.id, 'admin')
    const who = checkInstallLogin(install, f.people.editor.email, PASSWORD)!
    const { token } = createInstallSession(install, who.id)

    const onLegacy = request('/api/v1/pages', { token })
    expect(onLegacy.actor?.role).toBe('editor')
    expect(onLegacy.site).toBe(f.ctx.siteId)

    const onB = request('/api/v1/s/harbour/pages?x=1', { token })
    expect(onB.body).toBeUndefined()
    expect(onB.actor?.role).toBe('admin')
    expect(onB.site).toBe(siteId)
    expect(onB.event.path).toBe('/api/v1/pages?x=1')
    expect(sitesFor(install, who.id, false).map((s) => s.slug).sort()).toEqual(['harbour', install.prepare('SELECT slug FROM sites WHERE id = ?').pluck().get(f.ctx.siteId)].sort())

    const kate = createInstallSession(install, checkInstallLogin(install, f.people.publisher.email, PASSWORD)!.id).token
    expect(request('/api/v1/pages', { token: kate }).actor?.role).toBe('publisher')
    const hidden = request('/api/v1/s/harbour/pages', { token: kate })
    expect(hidden.status).toBe(404)
    expect(hidden.actor).toBeUndefined()
    expect(request('/api/v1/s/harbour/pages').status).toBe(404)
    expect(request('/api/v1/s/nowhere/pages', { token }).status).toBe(404)
  })

  it('serves the builder app for /s/<slug> pages, but leaves preview-host /s/ links to the preview route', () => {
    expect(request('/s/harbour/pages').event.path).toBe('/pages')
    const res = { statusCode: 200 } as ServerResponse
    const preview = createEvent({ headers: { 'x-skewstone-surface': 'preview' }, url: '/s/abc123', method: 'GET', socket: {} } as unknown as IncomingMessage, res)
    routeSiteRequest(preview)
    siteMw(preview)
    expect(preview.path).toBe('/s/abc123')
  })

  it('writes under /api/v1/s/<slug> need the builder Origin', () => {
    provision('harbour')
    const { token } = createInstallSession(install, f.people.host.id)
    expect(request('/api/v1/s/harbour/pages', { token, method: 'POST', origin: 'https://evil.example' }).status).toBe(403)
    expect(request('/api/v1/s/harbour/pages', { token, method: 'POST', origin: ORIGIN }).actor?.role).toBe('admin')
  })

  it('revoking all of a person\'s sessions on site #1 signs them out everywhere', () => {
    const { token } = createInstallSession(install, f.people.editor.id)
    expect(installSessionIdentity(install, token)?.id).toBe(f.people.editor.id)
    revokeAllSessions(f.ctx, f.people.editor.id)
    expect(installSessionIdentity(install, token)).toBeNull()
  })
})

describe('tokens (gate 7)', () => {
  it("a token for site #1 is refused on site B; pausing agents on #1 leaves B's running", () => {
    const { siteId, slug } = provision('harbour')
    const b = pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' }).ctx()
    const host = { id: f.people.host.id, role: 'admin' as const, isOperator: true }
    const adminA = { id: f.people.admin.id, role: 'admin' as const, isOperator: false }
    const tokenA = createAgentToken(f.ctx, adminA, { name: 'A bot', access: 'draft' } as never).secret as string
    const tokenB = createAgentToken(b, host, { name: 'B bot', access: 'draft' } as never).secret as string
    expect(() => authenticateAgent(b, tokenA, null)).toThrow()
    expect(authenticateAgent(b, tokenB, null)).toBeTruthy()
    setAgentsPaused(f.ctx, adminA, true)
    expect(() => authenticateAgent(f.ctx, tokenA, null)).toThrow()
    expect(authenticateAgent(b, tokenB, null)).toBeTruthy()
  })
})

describe('worker, releases and backups (gates 6, 9 and 10)', () => {
  it('jobs for two sites both drain, and one site failing does not stop the other', async () => {
    const a = provision('alpha')
    const c = provision('gamma')
    const rtA = pool.get({ id: a.siteId, slug: 'alpha', storageRef: 'v2', status: 'active' })
    const rtC = pool.get({ id: c.siteId, slug: 'gamma', storageRef: 'v2', status: 'active' })
    enqueueJob(rtA.ctx(), 'bin_cleanup', {})
    enqueueJob(rtC.ctx(), 'bin_cleanup', {})
    const boom = new Proxy({}, { get: () => { throw new Error('site A is broken') } }) as JobHandlers
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await drainOtherSites({ install, pool, dataRoot: f.dir, legacySiteId: f.ctx.siteId, rootDomain: null }, new Map([[a.siteId, boom]]))
    errors.mockRestore()
    const state = (rt: SiteRuntime) => rt.handle.sqlite.prepare("SELECT state FROM jobs WHERE kind = 'bin_cleanup'").pluck().get()
    expect(state(rtC)).toBe('done')
    // A's job stays leased and is retried when the lease runs out; it did not hold up C.
    expect(state(rtA)).not.toBe('done')
  })

  it('two sites publish into separate trees and flip current independently', async () => {
    const sites = ['alpha', 'gamma'].map((slug) => {
      const { siteId } = provision(slug)
      const rt = pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' })
      return { rt, writer: createFileReleaseWriter(rt.paths.root, { mediaDir: rt.paths.media }) }
    })
    for (const s of sites) await rebuildPublishedSite(s.rt.ctx(), s.writer)
    const [a, c] = sites.map((s) => readCurrentReleaseId(s.rt.paths.root))
    expect(a).toBeTruthy()
    expect(c).toBeTruthy()
    expect(sites[0]!.rt.paths.root).not.toBe(sites[1]!.rt.paths.root)
    await rebuildPublishedSite(sites[0]!.rt.ctx(), sites[0]!.writer)
    expect(readCurrentReleaseId(sites[0]!.rt.paths.root)).not.toBe(a)
    expect(readCurrentReleaseId(sites[1]!.rt.paths.root)).toBe(c)
    expect(existsSync(join(f.dir, 'current'))).toBe(false)
  })

  it('each site backs up to its own folder; restoring one leaves the other untouched', async () => {
    const key = Buffer.alloc(32, 7)
    process.env.SITEBUILDER_SECRET_KEY = key.toString('base64')
    const backupDir = join(f.dir, 'backups')
    const out = ['alpha', 'gamma'].map((slug) => {
      const { siteId } = provision(slug)
      return pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' })
    })
    const [a, c] = out as [SiteRuntime, SiteRuntime]
    expect(mediaDir(a.ctx())).toBe(a.paths.media)
    const archive = await createBackupArchive(a.ctx(), { mediaDir: a.paths.media })
    const storeA = resolveBackupStore({ SITEBUILDER_BACKUP_DIR: backupDir }, a.siteId)!
    await storeA.put('a.sbk', archive.bytes)
    expect(readdirSync(join(backupDir, a.siteId))).toEqual(['a.sbk'])
    expect(existsSync(join(backupDir, c.siteId))).toBe(false)
    expect(resolveBackupStore({ SITEBUILDER_BACKUP_DIR: backupDir })!.location).toBe(backupDir)

    a.handle.sqlite.prepare("UPDATE sites SET name = 'Changed'").run()
    const cBefore = c.handle.sqlite.prepare('SELECT name FROM sites').pluck().get()
    pool.close(a.siteId)
    const opened = decryptBackupArchive(archive.bytes, key)
    applyRestoredFiles(opened.extractDir, { dbPath: a.paths.db, mediaDir: a.paths.media })
    opened.cleanup()
    const reopened = pool.get({ id: a.siteId, slug: 'alpha', storageRef: 'v2', status: 'active' })
    expect(reopened.handle.sqlite.prepare('SELECT name FROM sites').pluck().get()).toBe('Site alpha')
    expect(c.handle.sqlite.prepare('SELECT name FROM sites').pluck().get()).toBe(cBefore)
  })
})

describe('site pool', () => {
  it('evicts the least recently used site over the cap but keeps one with queued jobs', () => {
    const small = new SitePool({ cap: 1, dataRoot: f.dir, migrations: loadMigrationsFromDir, install, legacy: () => legacy, hasPendingJobs: (rt) => !!rt.handle.sqlite.prepare("SELECT 1 FROM jobs WHERE state = 'queued'").get() })
    const one = small.get({ id: 'site_poolaaa1', slug: 'p1', storageRef: 'v2', status: 'active' })
    createSite(one.ctx(), { id: 'site_poolaaa1', name: 'P1' })
    enqueueJob(one.ctx(), 'bin_cleanup', {})
    small.get({ id: 'site_poolbbb2', slug: 'p2', storageRef: 'v2', status: 'active' })
    expect(small.has('site_poolaaa1')).toBe(true)
    small.get({ id: 'site_poolccc3', slug: 'p3', storageRef: 'v2', status: 'active' })
    expect(small.has('site_poolbbb2')).toBe(false)
    small.closeAll()
  })
})
