// Install-wide local backups (ADR 0028): format, verification and corruption, settings and keys, honest run states,
// retention, rights, and a two-site restore (roles, operator flag, secrets, encrypted and plain).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, cpSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { INSTALL_MIGRATIONS } from '../server/db/install-migrations'
import { decryptSecret, getSecret, secretKeyFromEnv, setSecret, type SecretName } from '../server/services/auth'
import {
  backupBanner,
  backupsToDelete,
  createBackupHandler,
  ensureBackupScheduled,
  generateBackupKeySetting,
  listRuns,
  performInstallBackup,
  readBackupSettings,
  requireBackupRight,
  saveBackupSettings,
  storedBackupKey,
  type PerformInput,
} from '../server/services/backup'
import { backupDirName, keyFingerprint, sealManifest, verifyBackup, type BackupManifest } from '../server/services/backup-format'
import { restoreBackup } from '../server/services/backup-restore'
import { runJobsOnce } from '../server/services/jobs'
import { openInstallDb, syncInstallFromSite } from '../server/services/multisite/phase1'
import { provisionSite } from '../server/services/multisite/sites'
import { setMultisite } from '../server/services/multisite/state'
import { SitePool } from '../server/services/site-pool'
import { SiteRuntime } from '../server/services/site-runtime'
import { setDbHandle } from '../server/utils/state'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { singleSiteFixture, type SiteFixture } from './multisite/fixture'

const SECRET = Buffer.alloc(32, 7)
const OTHER_SECRET = Buffer.alloc(32, 9)
const known = { knownSiteMigrations: loadMigrationsFromDir().map((m) => m.name), knownInstallMigrations: INSTALL_MIGRATIONS.map((m) => m.name) }

let f: SiteFixture
let pool: SitePool
let legacy: SiteRuntime
let alphaId: string
let out: string
let backups: string
const env = { ...process.env }

beforeEach(() => {
  f = singleSiteFixture()
  syncInstallFromSite(f.handle.sqlite, f.install)
  Object.assign(process.env, { SITEBUILDER_INSTALL_DB: join(f.dir, 'install.db'), SITEBUILDER_ROLES_FROM_INSTALL: '1', SITEBUILDER_SECRET_KEY: SECRET.toString('base64') })
  delete process.env.SITEBUILDER_BACKUP_DIR
  setDbHandle(f.handle, f.path)
  legacy = new SiteRuntime(f.ctx.siteId, { root: join(f.dir, 'site'), db: f.path, media: join(f.dir, 'media') } as never, f.handle, createDefaultRegistry())
  pool = new SitePool({ cap: 8, dataRoot: f.dir, migrations: loadMigrationsFromDir, install: f.install, legacy: () => legacy })
  setMultisite({ install: f.install, pool, dataRoot: f.dir, legacySiteId: f.ctx.siteId, rootDomain: null })
  alphaId = provisionSite(f.install, pool, f.dir, { name: 'Site alpha', slug: 'alpha', adminIdentityId: f.people.host.id }).siteId
  // Media originals for both sites, and a saved secret on site #1.
  mkdirSync(join(f.dir, 'media', 'originals'), { recursive: true })
  writeFileSync(join(f.dir, 'media', 'originals', 'med_hero.png'), 'hero-bytes')
  const alpha = pool.get({ id: alphaId, slug: 'alpha', storageRef: 'v2', status: 'active' })
  mkdirSync(join(alpha.paths.media, 'originals'), { recursive: true })
  writeFileSync(join(alpha.paths.media, 'originals', 'med_alpha.jpg'), 'alpha-bytes')
  setSecret(f.ctx, SECRET, 'cloudflare_token' as SecretName, 'cf-test-value', f.people.admin.id)
  out = mkdtempSync(join(tmpdir(), 'sb-backup-out-'))
  backups = join(out, 'backups')
  saveBackupSettings(f.install, { dir: backups }, { forbidden: [f.dir] })
})

afterEach(() => {
  setMultisite(null)
  f.close()
  rmSync(out, { recursive: true, force: true })
  process.env = { ...env }
})

let clock = Date.parse('2026-12-06T02:00:00Z')
const tick = () => new Date((clock += 1000))

function input(extra: Partial<PerformInput> = {}): PerformInput {
  return { install: f.install, legacy: { siteId: f.ctx.siteId, paths: legacy.paths, sqlite: f.handle.sqlite }, dataRoot: f.dir, appVersion: '0.0.0-test', trigger: 'manual', now: tick, minFreeMargin: 0, ...extra }
}

async function backup(extra: Partial<PerformInput> = {}) {
  const run = await performInstallBackup(input(extra))
  expect(run.reason ?? '').toBe(run.state === 'ok' ? (run.reason ?? '') : 'x')
  expect(run.state).toBe('ok')
  return run.path!
}

function freshTargets() {
  const root = mkdtempSync(join(out, 'restore-'))
  return { root, targets: { installDb: join(root, 'data', 'install.db'), legacy: { db: join(root, 'data', 'sitebuilder.db'), media: join(root, 'media'), root: join(root, 'site') }, dataRoot: join(root, 'data') } }
}

describe('a backup run', () => {
  it('copies install.db and every site, with a manifest and checksums, in a 0700 folder', async () => {
    const dir = await backup()
    expect(dir.startsWith(backups)).toBe(true)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as BackupManifest
    expect(m.encryption.encrypted).toBe(false)
    expect(m.sites.map((s) => s.slug)).toContain('alpha')
    expect(m.sites).toHaveLength(2)
    const paths = m.files.map((x) => x.path)
    expect(paths).toContain('install/install.db')
    expect(paths.filter((p) => /-(wal|shm)$/.test(p))).toEqual([])
    expect(paths).toContain(`sites/${f.ctx.siteId}/site.db`)
    expect(paths).toContain(`sites/${alphaId}/site.db`)
    expect(paths).toContain(`sites/${f.ctx.siteId}/media/originals/med_hero.png`)
    expect(paths).toContain(`sites/${alphaId}/media/originals/med_alpha.jpg`)
    expect(m.sites.find((s) => s.storageRef === 'legacy')!.secretsCount).toBe(1)
    expect(m.secretKeyFingerprint).toBe(keyFingerprint(SECRET, 'secrets'))
    // SHA256SUMS is in sha256sum -c format and includes the manifest.
    const sums = readFileSync(join(dir, 'SHA256SUMS'), 'utf8')
    expect(sums).toMatch(/^[0-9a-f]{64} {2}manifest\.json$/m)
    expect(verifyBackup(dir, known)).toMatchObject({ ok: true, problems: [] })
    expect(listRuns(f.install)[0]).toMatchObject({ state: 'ok', path: dir, encrypted: false })
    expect(backupBanner(f.install, tick())).toBeNull()
  })

  it('records failed, never done, when the folder is missing or not writable', async () => {
    saveBackupSettings(f.install, { dir: null })
    // A folder under a regular file can never be created.
    writeFileSync(join(out, 'a-file'), 'x')
    f.install.prepare("UPDATE install_settings SET value = ? WHERE key = 'backup.dir'").run(join(out, 'a-file', 'backups'))
    f.install.prepare("INSERT OR REPLACE INTO install_settings (key, value, updated_at) VALUES ('backup.dir', ?, 'now')").run(join(out, 'a-file', 'backups'))
    const run = await performInstallBackup(input())
    expect(run.state).toBe('failed')
    expect(run.reason).toMatch(/cannot be created/)
    expect(backupBanner(f.install, tick())).toMatchObject({ level: 'danger' })
    if (process.getuid?.() !== 0) {
      const ro = join(out, 'read-only')
      mkdirSync(ro, { mode: 0o500 })
      chmodSync(ro, 0o500)
      f.install.prepare("UPDATE install_settings SET value = ? WHERE key = 'backup.dir'").run(ro)
      const second = await performInstallBackup(input())
      expect(second.state).toBe('failed')
      expect(second.reason).toMatch(/not writable/)
    }
    expect(readdirSync(backups)).toEqual([])
  })

  it('records skipped when another run is in progress, and the job fails so admins hear about it', async () => {
    f.install.prepare("INSERT INTO backup_runs (id, started_at, state, encrypted, trigger) VALUES ('bkp_busy', ?, 'running', 0, 'manual')").run(new Date(clock).toISOString())
    const run = await performInstallBackup(input())
    expect(run.state).toBe('skipped')
    expect(backupBanner(f.install, tick())).toMatchObject({ level: 'warning' })
    f.install.prepare("DELETE FROM backup_runs WHERE id = 'bkp_busy'").run()

    // Through the job: the failure is a failed job and a notification, not a "done".
    saveBackupSettings(f.install, { dir: null })
    writeFileSync(join(out, 'blocker'), 'x')
    f.install.prepare("INSERT OR REPLACE INTO install_settings (key, value, updated_at) VALUES ('backup.dir', ?, 'now')").run(join(out, 'blocker', 'backups'))
    const handler = createBackupHandler({ legacy: () => input().legacy, dataRoot: () => f.dir, appVersion: () => 't' })
    expect(ensureBackupScheduled(f.ctx)).toBeTruthy()
    expect(ensureBackupScheduled(f.ctx)).toBeNull()
    f.handle.sqlite.prepare("UPDATE jobs SET run_at = '2000-01-01T00:00:00.000Z' WHERE kind = 'backup'").run()
    expect(await runJobsOnce(f.ctx, { backup: handler }, ['light'])).toBe(1)
    const job = f.handle.sqlite.prepare("SELECT state, last_error AS err FROM jobs WHERE kind = 'backup'").get() as { state: string; err: string }
    expect(job.state).toBe('failed')
    expect(job.err).toMatch(/Backup failed/)
    expect(Number(f.handle.sqlite.prepare("SELECT count(*) FROM notifications WHERE kind = 'backup_failed'").pluck().get())).toBeGreaterThan(0)
  })

  it('a backup job on another site is a no-op (backups run install-wide from site #1)', async () => {
    const handler = createBackupHandler({ legacy: () => input().legacy, dataRoot: () => f.dir, appVersion: () => 't' })
    const alpha = pool.get({ id: alphaId, slug: 'alpha', storageRef: 'v2', status: 'active' })
    expect(await handler.run(alpha.ctx(), { payload: {} } as never)).toEqual({ skipped: 'Backups run install-wide from site #1.' })
  })
})

describe('settings and the backup key', () => {
  it('rejects relative folders and folders inside the data', () => {
    expect(() => saveBackupSettings(f.install, { dir: 'backups' }, { forbidden: [f.dir] })).toThrow(/absolute/)
    expect(() => saveBackupSettings(f.install, { dir: join(f.dir, 'backups') }, { forbidden: [f.dir] })).toThrow(/inside/)
    expect(() => saveBackupSettings(f.install, { dir: '/a/../b' }, { forbidden: [] })).toThrow(/\.\./)
    expect(readBackupSettings(f.install, {}).effectiveDir).toBe(backups)
    saveBackupSettings(f.install, { dir: null })
    expect(readBackupSettings(f.install, {}).effectiveDir).toBe('/opt/skewstone/backups')
    expect(readBackupSettings(f.install, { SITEBUILDER_BACKUP_DIR: '/srv/b' }).effectiveDir).toBe('/srv/b')
  })

  it('encrypts only when ticked and a key exists; the key is stored encrypted and replacing it needs confirmation', async () => {
    saveBackupSettings(f.install, { encrypt: true })
    expect(readBackupSettings(f.install).encrypting).toBe(false)
    const plain = await performInstallBackup(input())
    expect(plain).toMatchObject({ state: 'ok', encrypted: false })
    expect(plain.reason).toMatch(/no backup key/)

    const { key, fingerprint } = generateBackupKeySetting(f.install, SECRET)
    const stored = f.install.prepare("SELECT value FROM install_settings WHERE key = 'backup.key'").pluck().get() as string
    expect(stored).not.toContain(key)
    expect(decryptSecret(SECRET, stored)).toBe(key)
    expect(storedBackupKey(f.install, SECRET)!.toString('base64')).toBe(key)
    expect(() => storedBackupKey(f.install, OTHER_SECRET)).toThrow(/cannot be read/)
    expect(readBackupSettings(f.install)).toMatchObject({ encrypting: true, keyFingerprint: fingerprint })
    expect(() => generateBackupKeySetting(f.install, SECRET)).toThrow(/already exists/)
    const second = generateBackupKeySetting(f.install, SECRET, { replace: true })
    expect(second.fingerprint).not.toBe(fingerprint)
  })

  it('needs backups.manage, and on a multisite install site #1 or the operator flag', () => {
    const alpha = pool.get({ id: alphaId, slug: 'alpha', storageRef: 'v2', status: 'active' })
    expect(() => requireBackupRight(f.ctx, { id: 'u', role: 'editor', isOperator: false }, f.ctx.siteId)).toThrow()
    expect(() => requireBackupRight(f.ctx, { id: 'u', role: 'admin', isOperator: false }, f.ctx.siteId)).not.toThrow()
    expect(() => requireBackupRight(alpha.ctx(), { id: 'u', role: 'admin', isOperator: false }, f.ctx.siteId)).toThrow()
    expect(() => requireBackupRight(alpha.ctx(), { id: 'u', role: 'admin', isOperator: true }, f.ctx.siteId)).not.toThrow()
  })
})

describe('verification and corruption', () => {
  const copyOf = (dir: string) => {
    const c = join(out, `copy-${Math.random().toString(36).slice(2)}`)
    cpSync(dir, c, { recursive: true })
    return c
  }

  it('catches flipped bytes, edited hashes, an edited manifest, missing and truncated files', async () => {
    const dir = await backup()
    const siteDb = `sites/${alphaId}/site.db`

    const flipped = copyOf(dir)
    const bytes = readFileSync(join(flipped, siteDb))
    bytes[200] = bytes[200]! ^ 0xff
    writeFileSync(join(flipped, siteDb), bytes)
    expect(verifyBackup(flipped, known).problems.join()).toMatch(/Checksum mismatch/)

    const sums = copyOf(dir)
    const text = readFileSync(join(sums, 'SHA256SUMS'), 'utf8').replace(/^[0-9a-f]{64}(?= {2}install\/install\.db)/m, '0'.repeat(64))
    writeFileSync(join(sums, 'SHA256SUMS'), text)
    expect(verifyBackup(sums, known).problems.join()).toMatch(/SHA256SUMS disagrees/)

    const edited = copyOf(dir)
    const m = readFileSync(join(edited, 'manifest.json'), 'utf8').replace('"0.0.0-test"', '"9.9.9"')
    writeFileSync(join(edited, 'manifest.json'), m)
    expect(verifyBackup(edited, known).problems.join()).toMatch(/manifest.sha256/)

    const missing = copyOf(dir)
    rmSync(join(missing, `sites/${alphaId}/media/originals/med_alpha.jpg`))
    expect(verifyBackup(missing, known).problems.join()).toMatch(/Missing file/)

    const truncated = copyOf(dir)
    truncateSync(join(truncated, 'install/install.db'), 100)
    expect(verifyBackup(truncated, known).problems.join()).toMatch(/Wrong size/)

    expect(verifyBackup(join(out, 'nope'), known).ok).toBe(false)
  })

  it('refuses a backup made by a newer version', async () => {
    const dir = copyOf(await backup())
    const db = new Database(join(dir, `sites/${alphaId}/site.db`))
    db.prepare("INSERT INTO __migrations (name, applied_at) VALUES ('9999_future.sql', 'x')").run()
    db.close()
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as BackupManifest
    const { files: _files, ...rest } = manifest
    rest.sites = rest.sites.map((s) => (s.id === alphaId ? { ...s, schema: '9999_future.sql' } : s))
    sealManifest(dir, rest)
    const v = verifyBackup(dir, known)
    expect(v.ok).toBe(false)
    expect(v.problems.join()).toMatch(/newer version/)
    await expect(restoreBackup({ dir, targets: freshTargets().targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET, render: false })).rejects.toThrow(/newer version/)
  })

  it('keeps everything from the last 48 hours, then 14 daily and 8 weekly', () => {
    const names: string[] = []
    const start = Date.parse('2026-01-01T02:00:00Z')
    for (let i = 0; i < 80; i++) names.push(backupDirName(new Date(start + i * 86400000)))
    const drop = new Set(backupsToDelete([...names, 'unrelated', `${names[79]}.partial`], new Date(start + 79 * 86400000)))
    const kept = names.filter((n) => !drop.has(n))
    expect(kept.length).toBeGreaterThanOrEqual(14)
    expect(kept.length).toBeLessThanOrEqual(22)
    for (const n of names.slice(-14)) expect(drop.has(n)).toBe(false)
    expect(drop.has('unrelated')).toBe(false)
    // Several runs in one day: all kept while recent, one per day afterwards.
    const day = ['backup-20261206T020000Z', 'backup-20261206T120000Z', 'backup-20261206T180000Z']
    expect(backupsToDelete(day, new Date('2026-12-06T19:00:00Z'))).toEqual([])
    expect(backupsToDelete(day, new Date('2026-12-10T00:00:00Z')).sort()).toEqual(['backup-20261206T020000Z', 'backup-20261206T120000Z'])
  })
})

describe('restore into a fresh install (two sites)', () => {
  async function check(targets: ReturnType<typeof freshTargets>['targets'], opts: { secretsKept: boolean }) {
    const install = openInstallDb(targets.installDb)
    try {
      const role = (email: string) => install.prepare('SELECT m.role FROM memberships m JOIN identities i ON i.id = m.identity_id WHERE lower(i.email) = lower(?) AND m.site_id = ?').pluck().get(email, f.ctx.siteId)
      expect(role(f.people.admin.email)).toBe('admin')
      expect(role(f.people.editor.email)).toBe('editor')
      expect(role(f.people.publisher.email)).toBe('publisher')
      expect(install.prepare('SELECT platform_operator FROM identities WHERE id = ?').pluck().get(f.people.host.id)).toBe(1)
      expect(install.prepare("SELECT count(*) FROM sites WHERE status != 'deleted'").pluck().get()).toBe(2)
    } finally {
      install.close()
    }
    const legacyDb = new Database(targets.legacy.db, { readonly: true })
    const secretRow = legacyDb.prepare("SELECT ciphertext FROM secrets WHERE name = 'cloudflare_token'").pluck().get() as string | undefined
    legacyDb.close()
    if (opts.secretsKept) expect(decryptSecret(SECRET, secretRow!)).toBe('cf-test-value')
    else expect(secretRow).toBeUndefined()
    const alphaDb = new Database(join(targets.dataRoot, 'sites', alphaId, 'site.db'), { readonly: true })
    expect(alphaDb.prepare('SELECT name FROM sites').pluck().get()).toBe('Site alpha')
    alphaDb.close()
    expect(readFileSync(join(targets.legacy.media, 'originals', 'med_hero.png'), 'utf8')).toBe('hero-bytes')
    expect(readFileSync(join(targets.dataRoot, 'sites', alphaId, 'media', 'originals', 'med_alpha.jpg'), 'utf8')).toBe('alpha-bytes')
  }

  it('plain: restores roles, the operator flag, secrets and media, and re-renders pages', async () => {
    const dir = await backup()
    const { targets } = freshTargets()
    const r = await restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET })
    expect(r.sites).toHaveLength(2)
    expect(r.sites.every((s) => s.pages !== null)).toBe(true)
    await check(targets, { secretsKept: true })
    expect(existsSync(join(targets.legacy.root, 'current'))).toBe(true)
    // A second restore onto the same place needs --force and moves the data aside.
    await expect(restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET, render: false })).rejects.toThrow(/--force/)
    const again = await restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET, render: false, force: true })
    expect(again.movedAside.length).toBeGreaterThan(0)
    await check(targets, { secretsKept: true })
  })

  it('a wrong secrets key stops the restore unless secrets are dropped', async () => {
    const dir = await backup()
    const { targets } = freshTargets()
    await expect(restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: OTHER_SECRET, render: false })).rejects.toThrow(/SITEBUILDER_SECRET_KEY is not the key/)
    expect(existsSync(targets.installDb)).toBe(false)
    const r = await restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: OTHER_SECRET, render: false, withoutSecrets: true })
    expect(Object.values(r.droppedSecrets).flat()).toEqual(['cloudflare_token'])
    await check(targets, { secretsKept: false })
  })

  it('encrypted: verifies without the key, refuses a missing or wrong key, restores with the right one', async () => {
    saveBackupSettings(f.install, { encrypt: true })
    const { key } = generateBackupKeySetting(f.install, SECRET)
    const backupKey = Buffer.from(key, 'base64')
    const dir = await backup()
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as BackupManifest
    expect(m.encryption).toMatchObject({ encrypted: true, keyFingerprint: keyFingerprint(backupKey, 'backup') })
    expect(m.files.filter((x) => (x.path.startsWith('sites/') || x.path.startsWith('install/')) && !x.path.endsWith('.enc')).map((x) => x.path)).toEqual([])
    // The plaintext is not in the files.
    expect(readFileSync(join(dir, `sites/${f.ctx.siteId}/media/originals/med_hero.png.enc`)).includes('hero-bytes')).toBe(false)

    const noKey = verifyBackup(dir, known)
    expect(noKey.ok).toBe(true)
    expect(noKey.notes.join()).toMatch(/give the backup key/)
    expect(verifyBackup(dir, { ...known, backupKey })).toMatchObject({ ok: true })
    const wrong = Buffer.alloc(32, 1)
    expect(verifyBackup(dir, { ...known, backupKey: wrong }).problems.join()).toMatch(/does not match/)

    const { targets } = freshTargets()
    await expect(restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET, render: false })).rejects.toThrow(/backup-key-file/)
    await expect(restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET, backupKey: wrong, render: false })).rejects.toThrow(/does not match/)
    expect(existsSync(targets.installDb)).toBe(false)
    await restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: SECRET, backupKey, render: false })
    await check(targets, { secretsKept: true })
    // The backup key setting came back too, still readable with the same secret key.
    const install = openInstallDb(targets.installDb)
    expect(storedBackupKey(install, SECRET)!.equals(backupKey)).toBe(true)
    install.close()
  })

  it('encrypted with a different secrets key: the stored backup key is cleared and secrets dropped', async () => {
    saveBackupSettings(f.install, { encrypt: true })
    const { key } = generateBackupKeySetting(f.install, SECRET)
    const dir = await backup()
    const { targets } = freshTargets()
    const r = await restoreBackup({ dir, targets, siteMigrations: loadMigrationsFromDir(), secretKey: OTHER_SECRET, backupKey: Buffer.from(key, 'base64'), render: false, withoutSecrets: true })
    expect(r.notes.join()).toMatch(/backup key setting was cleared/)
    const install = openInstallDb(targets.installDb)
    expect(readBackupSettings(install).hasKey).toBe(false)
    install.close()
    expect(readdirSync(targets.dataRoot)).toContain('install.db')
    void secretKeyFromEnv
    void getSecret
  })
})
