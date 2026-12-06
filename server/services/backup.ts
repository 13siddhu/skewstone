// Install-wide backups to a local folder (ADR 0028). One run copies install.db and every site's database and media
// originals into `<dir>/backup-<stamp>/` with a manifest and checksums. Copying the folder off the box is the
// sysadmin's job. Encryption is optional and uses a dedicated backup key, stored here encrypted under
// SITEBUILDER_SECRET_KEY. Every run is recorded as ok, failed or skipped, never a silent "done".
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, unlinkSync, writeFileSync, chmodSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path'
import Database from 'better-sqlite3'
import { can } from '../../shared/roles'
import { newId } from '../../shared/ids'
import { decryptSecret, encryptSecret, secretKeyFromEnv } from './auth'
import type { ActingAs, ServiceCtx } from './context'
import { AppError, forbidden } from './errors'
import { enqueueJob, type JobHandler } from './jobs'
import { maybeInstallOf } from './install-db'
import { mediaPaths } from './media'
import { v2SitePaths, type SitePaths } from './multisite/site-paths'
import { notify } from './notify'
import { accessOf } from './people-access'
import { users, jobs } from '../db/schema'
import { and, desc, eq } from 'drizzle-orm'
import { demoMode } from './demo-mode'
import {
  BACKUP_FORMAT,
  PARTIAL_SUFFIX,
  ENCRYPTED_SUFFIX,
  backupDirName,
  dateFromBackupDir,
  encryptFileBytes,
  generateBackupKey,
  integrityOf,
  keyFingerprint,
  sealManifest,
  type BackupManifest,
  type ManifestSite,
} from './backup-format'

export const DEFAULT_BACKUP_DIR = '/opt/skewstone/backups'
export const NIGHTLY_KEEP = 14
export const WEEKLY_KEEP = 8
/** A last good backup older than this shows a warning banner (the worker may have stopped). */
export const STALE_AFTER_MS = 36 * 60 * 60 * 1000
const MIN_FREE_MARGIN = 50 * 1024 * 1024

export type RunState = 'running' | 'ok' | 'failed' | 'skipped'

// ---------------------------------------------------------------- settings (install.db install_settings)

const K = { dir: 'backup.dir', encrypt: 'backup.encrypt', key: 'backup.key', keyFp: 'backup.key_fingerprint', keyAt: 'backup.key_created_at' } as const

function getSetting(install: Database.Database, key: string): string | null {
  return (install.prepare('SELECT value FROM install_settings WHERE key = ?').pluck().get(key) as string | undefined) ?? null
}

function setSetting(install: Database.Database, key: string, value: string | null, now = new Date()) {
  if (value === null) install.prepare('DELETE FROM install_settings WHERE key = ?').run(key)
  else install.prepare('INSERT INTO install_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, value, now.toISOString())
}

export interface BackupSettings {
  /** The folder saved in Settings, or null to use the default. */
  dir: string | null
  /** Where backups are actually written: the setting, else SITEBUILDER_BACKUP_DIR, else /opt/skewstone/backups. */
  effectiveDir: string
  encrypt: boolean
  hasKey: boolean
  keyFingerprint: string | null
  keyCreatedAt: string | null
  /** True only when the box is ticked and a key exists. */
  encrypting: boolean
}

export function readBackupSettings(install: Database.Database, env: NodeJS.ProcessEnv = process.env): BackupSettings {
  const dir = getSetting(install, K.dir)
  const encrypt = getSetting(install, K.encrypt) === '1'
  const hasKey = !!getSetting(install, K.key)
  return {
    dir,
    effectiveDir: dir ?? env.SITEBUILDER_BACKUP_DIR?.trim() ?? DEFAULT_BACKUP_DIR,
    encrypt,
    hasKey,
    keyFingerprint: getSetting(install, K.keyFp),
    keyCreatedAt: getSetting(install, K.keyAt),
    encrypting: encrypt && hasKey,
  }
}

/** Check a destination folder: absolute, outside the data folders, creatable, writable, with room to spare. */
export function checkBackupDir(dir: string, opts: { forbidden?: string[]; needBytes?: number } = {}): { ok: true; freeBytes: number } | { ok: false; problem: string } {
  if (!dir || !isAbsolute(dir)) return { ok: false, problem: 'The backup folder must be an absolute path, such as /opt/skewstone/backups.' }
  if (dir.split(/[\\/]/).includes('..')) return { ok: false, problem: 'The backup folder cannot contain "..".' }
  const target = normalize(resolve(dir))
  for (const f of opts.forbidden ?? []) {
    const base = normalize(resolve(f))
    if (target === base || target.startsWith(base + sep) || base.startsWith(target + sep)) return { ok: false, problem: `The backup folder cannot be inside, or contain, the site's data folder (${base}).` }
  }
  try {
    mkdirSync(target, { recursive: true, mode: 0o700 })
  } catch (error) {
    return { ok: false, problem: `The backup folder ${target} cannot be created (${(error as NodeJS.ErrnoException).code ?? 'error'}).` }
  }
  if (!statSync(target).isDirectory()) return { ok: false, problem: `${target} is not a folder.` }
  const probe = join(target, `.write-test-${process.pid}-${Date.now()}`)
  try {
    writeFileSync(probe, 'ok')
    unlinkSync(probe)
  } catch (error) {
    return { ok: false, problem: `The backup folder ${target} is not writable (${(error as NodeJS.ErrnoException).code ?? 'error'}).` }
  }
  let freeBytes = Number.MAX_SAFE_INTEGER
  try {
    const s = statfsSync(target)
    freeBytes = s.bavail * s.bsize
  } catch {
    // statfs is not available everywhere; skip the space check rather than block.
  }
  if (opts.needBytes !== undefined && freeBytes < opts.needBytes) {
    return { ok: false, problem: `Not enough free space in ${target}: ${mb(freeBytes)} free, about ${mb(opts.needBytes)} needed.` }
  }
  return { ok: true, freeBytes }
}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`

export function saveBackupSettings(install: Database.Database, patch: { dir?: string | null; encrypt?: boolean }, opts: { forbidden?: string[]; now?: Date } = {}): BackupSettings {
  if (patch.dir !== undefined) {
    const dir = patch.dir === null || patch.dir.trim() === '' ? null : patch.dir.trim()
    if (dir) {
      const check = checkBackupDir(dir, { forbidden: opts.forbidden })
      if (!check.ok) throw new AppError('validation_failed', check.problem, [{ path: 'dir', message: check.problem }])
    }
    setSetting(install, K.dir, dir ? normalize(dir) : null, opts.now)
  }
  if (patch.encrypt !== undefined) setSetting(install, K.encrypt, patch.encrypt ? '1' : '0', opts.now)
  return readBackupSettings(install)
}

/**
 * Make a new backup key. It is returned once (base64) and stored encrypted under SITEBUILDER_SECRET_KEY. Replacing an
 * existing key needs `replace: true`: backups made with the old key still need the old key.
 */
export function generateBackupKeySetting(install: Database.Database, secretKey: Buffer, opts: { replace?: boolean; now?: Date } = {}): { key: string; fingerprint: string } {
  if (getSetting(install, K.key) && !opts.replace) {
    throw new AppError('conflict', 'A backup key already exists. Replacing it means older encrypted backups still need the old key. Confirm to replace it.')
  }
  const key = generateBackupKey()
  const fingerprint = keyFingerprint(key, 'backup')
  const now = opts.now ?? new Date()
  setSetting(install, K.key, encryptSecret(secretKey, key.toString('base64')), now)
  setSetting(install, K.keyFp, fingerprint, now)
  setSetting(install, K.keyAt, now.toISOString(), now)
  return { key: key.toString('base64'), fingerprint }
}

/** The stored backup key, decrypted. Null when none was generated. Throws when SITEBUILDER_SECRET_KEY cannot open it. */
export function storedBackupKey(install: Database.Database, secretKey: Buffer | null): Buffer | null {
  const stored = getSetting(install, K.key)
  if (!stored) return null
  if (!secretKey) throw new Error('SITEBUILDER_SECRET_KEY is not set, so the backup key cannot be read.')
  try {
    return Buffer.from(decryptSecret(secretKey, stored), 'base64')
  } catch {
    throw new Error('The stored backup key cannot be read with this SITEBUILDER_SECRET_KEY. Generate a new backup key.')
  }
}

// ---------------------------------------------------------------- the run

export interface BackupSource {
  id: string
  slug: string
  name: string
  status: string
  storageRef: 'legacy' | 'v2'
  paths: Pick<SitePaths, 'db' | 'media' | 'root'>
  /** An open connection to snapshot from (the legacy site's live handle). Otherwise the file is opened for the copy. */
  sqlite?: Database.Database
}

/** Every site in install.db that is not deleted, with its paths. The legacy site uses the given paths. */
export function installSources(install: Database.Database, legacy: { siteId: string; paths: SitePaths; sqlite?: Database.Database } | null, dataRoot: string): BackupSource[] {
  const rows = install.prepare("SELECT id, slug, name, status, storage_ref AS storageRef FROM sites WHERE status != 'deleted' ORDER BY created_at, id").all() as { id: string; slug: string; name: string; status: string; storageRef: 'legacy' | 'v2' }[]
  const out: BackupSource[] = []
  for (const r of rows) {
    if (r.storageRef === 'legacy') {
      if (!legacy || legacy.siteId !== r.id) continue
      out.push({ ...r, paths: legacy.paths, sqlite: legacy.sqlite })
    } else {
      out.push({ ...r, paths: v2SitePaths(dataRoot, r.id) })
    }
  }
  return out
}

export interface RunBackupInput {
  install: Database.Database
  sources: BackupSource[]
  dir: string
  appVersion: string
  secretKey: Buffer | null
  backupKey: Buffer | null
  forbidden?: string[]
  now?: () => Date
  minFreeMargin?: number
}

export interface RunBackupResult {
  path: string
  bytes: number
  files: number
  manifest: BackupManifest
}

function dirSize(dir: string): number {
  if (!existsSync(dir)) return 0
  let n = 0
  for (const name of readdirSync(dir)) {
    const st = statSync(join(dir, name))
    n += st.isDirectory() ? dirSize(join(dir, name)) : st.size
  }
  return n
}

function fileSize(p: string): number {
  let n = 0
  for (const x of ['', '-wal']) if (existsSync(p + x)) n += statSync(p + x).size
  return n
}

/** Online copy, then out of WAL mode so the whole database is in the one file (no -wal or -shm beside it). */
async function snapshot(from: Database.Database, to: string) {
  await from.backup(to)
  const copy = new Database(to)
  try {
    copy.pragma('journal_mode = DELETE')
  } finally {
    copy.close()
  }
  for (const x of ['-wal', '-shm']) if (existsSync(to + x)) throw new Error(`The snapshot of ${to} left a ${x} file behind.`)
}

function protect(path: string, plainKey: Buffer | null): string {
  if (!plainKey) {
    chmodSync(path, 0o600)
    return path
  }
  const out = path + ENCRYPTED_SUFFIX
  writeFileSync(out, encryptFileBytes(plainKey, readFileSync(path)), { mode: 0o600 })
  rmSync(path)
  return out
}

/** Write one install-wide backup folder. Throws with a plain reason on any failure; the partial folder is removed. */
export async function runBackup(input: RunBackupInput): Promise<RunBackupResult> {
  const now = input.now ?? (() => new Date())
  const estimate = fileSize(input.install.name) + input.sources.reduce((n, s) => n + fileSize(s.paths.db) + dirSize(mediaPaths(s.paths.media).originals), 0)
  const check = checkBackupDir(input.dir, { forbidden: input.forbidden, needBytes: Math.ceil(estimate * 1.25) + (input.minFreeMargin ?? MIN_FREE_MARGIN) })
  if (!check.ok) throw new Error(check.problem)
  const root = normalize(resolve(input.dir))
  const name = backupDirName(now())
  const finalDir = join(root, name)
  const staging = finalDir + PARTIAL_SUFFIX
  if (existsSync(finalDir)) throw new Error(`${finalDir} already exists.`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true, mode: 0o700 })
  const key = input.backupKey
  try {
    // install.db first, then each site: database, then its originals (so the database never points at a file the
    // backup does not have, except uploads that land mid-run, which are reported as missing).
    mkdirSync(join(staging, 'install'), { mode: 0o700 })
    const installCopy = join(staging, 'install', 'install.db')
    await snapshot(input.install, installCopy)
    const installCheck = integrityOf(installCopy)
    if (installCheck.integrity !== 'ok') throw new Error(`install.db snapshot failed its integrity check: ${installCheck.integrity.slice(0, 120)}`)
    const installRel = protect(installCopy, key).slice(staging.length + 1)

    const sites: ManifestSite[] = []
    for (const s of input.sources) {
      if (!existsSync(s.paths.db)) throw new Error(`The database for site ${s.slug} is missing (${s.paths.db}).`)
      const siteDir = join(staging, 'sites', s.id)
      mkdirSync(join(siteDir, 'media', 'originals'), { recursive: true, mode: 0o700 })
      const copy = join(siteDir, 'site.db')
      const own = s.sqlite ?? new Database(s.paths.db, { fileMustExist: true })
      try {
        await snapshot(own, copy)
      } finally {
        if (!s.sqlite) own.close()
      }
      const { integrity, schema } = integrityOf(copy)
      if (integrity !== 'ok') throw new Error(`Site ${s.slug}: database snapshot failed its integrity check: ${integrity.slice(0, 120)}`)
      const snap = new Database(copy, { readonly: true })
      let liveMedia: string[] = []
      let secretsCount = 0
      try {
        liveMedia = (snap.prepare('SELECT id FROM media WHERE deleted_at IS NULL').pluck().all() as string[])
        secretsCount = Number(snap.prepare('SELECT count(*) FROM secrets').pluck().get())
      } finally {
        snap.close()
      }
      const dbRel = protect(copy, key).slice(staging.length + 1)
      const originals = mediaPaths(s.paths.media).originals
      const names = existsSync(originals) ? readdirSync(originals).filter((n) => statSync(join(originals, n)).isFile()) : []
      for (const n of names) {
        const dest = join(siteDir, 'media', 'originals', n)
        cpSync(join(originals, n), dest)
        protect(dest, key)
      }
      const missingOriginals = liveMedia.filter((id) => !names.some((n) => n.startsWith(id))).length
      sites.push({ id: s.id, slug: s.slug, name: s.name, storageRef: s.storageRef, status: s.status, db: dbRel, schema, integrity, mediaCount: names.length, missingOriginals, secretsCount })
    }
    const manifest = sealManifest(staging, {
      format: BACKUP_FORMAT,
      createdAt: now().toISOString(),
      appVersion: input.appVersion,
      install: { db: installRel, schema: installCheck.schema, integrity: installCheck.integrity },
      sites,
      encryption: { encrypted: !!key, algorithm: key ? 'aes-256-gcm' : null, keyFingerprint: key ? keyFingerprint(key, 'backup') : null },
      secretKeyFingerprint: input.secretKey ? keyFingerprint(input.secretKey, 'secrets') : null,
    })
    renameSync(staging, finalDir)
    chmodSync(finalDir, 0o700)
    const bytes = manifest.files.reduce((n, f) => n + f.size, 0)
    return { path: finalDir, bytes, files: manifest.files.length, manifest }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
}

// ---------------------------------------------------------------- retention

/** Every backup from the last 48 hours is kept (a manual run never removes the night's), then 14 daily and 8 weekly. */
export const KEEP_ALL_MS = 48 * 3600_000

export function backupsToDelete(names: string[], now = new Date()): string[] {
  const dated = names
    .map((name) => ({ name, at: dateFromBackupDir(name) }))
    .filter((x): x is { name: string; at: Date } => !!x.at)
    .sort((a, b) => b.at.getTime() - a.at.getTime())
  const keep = new Set<string>(dated.filter((d) => now.getTime() - d.at.getTime() < KEEP_ALL_MS).map((d) => d.name))
  const days = new Set<string>()
  for (const item of dated) {
    const day = item.at.toISOString().slice(0, 10)
    if (days.has(day)) continue
    if (days.size >= NIGHTLY_KEEP) break
    days.add(day)
    keep.add(item.name)
  }
  const weeks = new Set<string>()
  for (const item of dated) {
    const week = isoWeek(item.at)
    if (weeks.has(week)) continue
    if (weeks.size >= WEEKLY_KEEP) break
    weeks.add(week)
    keep.add(item.name)
  }
  return dated.map((d) => d.name).filter((n) => !keep.has(n))
}

function isoWeek(at: Date): string {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)).padStart(2, '0')}`
}

/** Remove backups outside the retention window, and unfinished folders older than a day. Call after a good run only. */
export function pruneBackups(dir: string, now = new Date()): string[] {
  if (!existsSync(dir)) return []
  const names = readdirSync(dir)
  const drop = backupsToDelete(names, now)
  for (const n of drop) rmSync(join(dir, n), { recursive: true, force: true })
  for (const n of names.filter((x) => x.endsWith(PARTIAL_SUFFIX))) {
    const full = join(dir, n)
    if (now.getTime() - statSync(full).mtimeMs > 24 * 3600_000) {
      rmSync(full, { recursive: true, force: true })
      drop.push(n)
    }
  }
  return drop
}

export function listStoredBackups(dir: string): { name: string; createdAt: string | null; bytes: number | null; encrypted: boolean | null }[] {
  let names: string[]
  try {
    names = statSync(dir).isDirectory() ? readdirSync(dir) : []
  } catch {
    return []
  }
  return names
    .filter((n) => dateFromBackupDir(n))
    .sort()
    .reverse()
    .map((name) => {
      try {
        const m = JSON.parse(readFileSync(join(dir, name, 'manifest.json'), 'utf8')) as BackupManifest
        return { name, createdAt: m.createdAt, bytes: m.files.reduce((n, f) => n + f.size, 0), encrypted: m.encryption?.encrypted ?? false }
      } catch {
        return { name, createdAt: null, bytes: null, encrypted: null }
      }
    })
}

// ---------------------------------------------------------------- recorded runs (install.db backup_runs)

export interface BackupRun {
  id: string
  startedAt: string
  finishedAt: string | null
  state: RunState
  reason: string | null
  path: string | null
  bytes: number | null
  files: number | null
  encrypted: boolean
  trigger: string
}

function rowToRun(r: Record<string, unknown>): BackupRun {
  return {
    id: String(r.id),
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string | null) ?? null,
    state: r.state as RunState,
    reason: (r.reason as string | null) ?? null,
    path: (r.path as string | null) ?? null,
    bytes: (r.bytes as number | null) ?? null,
    files: (r.files as number | null) ?? null,
    encrypted: r.encrypted === 1,
    trigger: String(r.trigger),
  }
}

export function listRuns(install: Database.Database, limit = 20): BackupRun[] {
  return (install.prepare('SELECT * FROM backup_runs ORDER BY started_at DESC, id DESC LIMIT ?').all(limit) as Record<string, unknown>[]).map(rowToRun)
}

export interface PerformInput {
  install: Database.Database
  legacy: { siteId: string; paths: SitePaths; sqlite?: Database.Database } | null
  dataRoot: string
  appVersion: string
  trigger: 'schedule' | 'manual' | 'cli'
  env?: NodeJS.ProcessEnv
  now?: () => Date
  minFreeMargin?: number
}

/** Run a backup with the saved settings and record it. Never throws: the run says ok, failed or skipped, and why. */
export async function performInstallBackup(input: PerformInput): Promise<BackupRun> {
  const env = input.env ?? process.env
  const now = input.now ?? (() => new Date())
  const { install } = input
  const id = newId('backupRun', now().getTime())
  const running = install.prepare("SELECT id FROM backup_runs WHERE state = 'running' AND started_at > ?").get(new Date(now().getTime() - 2 * 3600_000).toISOString())
  install.prepare('INSERT INTO backup_runs (id, started_at, state, encrypted, trigger) VALUES (?, ?, ?, 0, ?)').run(id, now().toISOString(), running ? 'skipped' : 'running', input.trigger)
  const finish = (state: RunState, fields: { reason?: string | null; path?: string; bytes?: number; files?: number; encrypted?: boolean }) => {
    install
      .prepare('UPDATE backup_runs SET state = ?, finished_at = ?, reason = ?, path = ?, bytes = ?, files = ?, encrypted = ? WHERE id = ?')
      .run(state, now().toISOString(), fields.reason ?? null, fields.path ?? null, fields.bytes ?? null, fields.files ?? null, fields.encrypted ? 1 : 0, id)
    return rowToRun(install.prepare('SELECT * FROM backup_runs WHERE id = ?').get(id) as Record<string, unknown>)
  }
  if (running) return finish('skipped', { reason: 'Another backup is already running.' })
  try {
    const settings = readBackupSettings(install, env)
    let secretKey: Buffer | null = null
    try {
      secretKey = env.SITEBUILDER_SECRET_KEY ? secretKeyFromEnv(env.SITEBUILDER_SECRET_KEY) : null
    } catch {
      secretKey = null
    }
    const backupKey = settings.encrypting ? storedBackupKey(install, secretKey) : null
    const sources = installSources(install, input.legacy, input.dataRoot)
    const forbidden = [input.dataRoot, ...sources.flatMap((s) => [dirname(s.paths.db), s.paths.media, s.paths.root])]
    const result = await runBackup({ install, sources, dir: settings.effectiveDir, appVersion: input.appVersion, secretKey, backupKey, forbidden: [...new Set(forbidden)], now, minFreeMargin: input.minFreeMargin })
    pruneBackups(normalize(resolve(settings.effectiveDir)), now())
    const note = settings.encrypt && !settings.hasKey ? 'Encryption is ticked but no backup key was generated, so this backup is not encrypted.' : null
    return finish('ok', { reason: note, path: result.path, bytes: result.bytes, files: result.files, encrypted: !!backupKey })
  } catch (error) {
    return finish('failed', { reason: error instanceof Error ? error.message : String(error) })
  }
}

export interface BackupBanner {
  level: 'danger' | 'warning'
  message: string
}

export function backupBanner(install: Database.Database, now = new Date(), env: NodeJS.ProcessEnv = process.env): BackupBanner | null {
  const [last] = listRuns(install, 1)
  const settings = readBackupSettings(install, env)
  if (!last) return { level: 'warning', message: `No backup has run yet. Backups go to ${settings.effectiveDir}.` }
  if (last.state === 'failed') return { level: 'danger', message: `The last backup failed: ${last.reason ?? 'unknown error'}` }
  if (last.state === 'skipped') return { level: 'warning', message: `The last backup was skipped: ${last.reason ?? 'no reason given'}` }
  const lastOk = install.prepare("SELECT finished_at FROM backup_runs WHERE state = 'ok' ORDER BY finished_at DESC LIMIT 1").pluck().get() as string | undefined
  if (lastOk && now.getTime() - Date.parse(lastOk) > STALE_AFTER_MS) return { level: 'warning', message: `The last good backup is more than 36 hours old (${lastOk}). Check that the builder's worker is running.` }
  if (settings.encrypt && !settings.hasKey) return { level: 'warning', message: 'Encrypt backups is ticked, but no backup key has been generated, so backups are not encrypted.' }
  return null
}

export function backupStatus(install: Database.Database, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  const settings = readBackupSettings(install, env)
  return { settings, runs: listRuns(install), banner: backupBanner(install, now, env), stored: listStoredBackups(normalize(resolve(settings.effectiveDir))), defaultDir: DEFAULT_BACKUP_DIR }
}

// ---------------------------------------------------------------- jobs and permissions

/**
 * May this person see and change the install's backups? `backups.manage` (admins and operators), and on a multisite
 * install only from site #1 or as an operator, because a backup holds every site.
 */
export function requireBackupRight(ctx: ServiceCtx, actor: ActingAs, legacySiteId: string | null) {
  if (!can(actor, 'backups.manage')) throw forbidden()
  if (legacySiteId && ctx.siteId !== legacySiteId && !actor.isOperator) throw forbidden()
}

export function requestBackup(ctx: ServiceCtx, actor: ActingAs, opts: { legacyCtx?: ServiceCtx | null; legacySiteId?: string | null } = {}): { jobId: string } {
  requireBackupRight(ctx, actor, opts.legacySiteId ?? null)
  const target = opts.legacyCtx ?? ctx
  return { jobId: enqueueJob(target, 'backup', { reason: 'manual' }, { createdBy: actor.id, maxAttempts: 1 }) }
}

/** If no backup job is queued and none ran in the last 20 hours, queue one (site #1's job table drives the install). */
export function ensureBackupScheduled(ctx: ServiceCtx, now = ctx.now()): string | null {
  if (demoMode()) return null
  const queued = ctx.db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.siteId, ctx.siteId), eq(jobs.kind, 'backup'), eq(jobs.state, 'queued'))).get()
  if (queued) return null
  const last = ctx.db.select({ finishedAt: jobs.finishedAt, state: jobs.state, createdAt: jobs.createdAt }).from(jobs).where(and(eq(jobs.siteId, ctx.siteId), eq(jobs.kind, 'backup'))).orderBy(desc(jobs.createdAt)).get()
  if (last?.state === 'running') return null
  const lastAt = last?.finishedAt ?? last?.createdAt
  if (lastAt && now.getTime() - Date.parse(lastAt) < 20 * 3600_000) return null
  return enqueueJob(ctx, 'backup', { reason: 'schedule' }, { runAt: now, maxAttempts: 1 })
}

export function operatorsToNotify(ctx: ServiceCtx): string[] {
  return ctx.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.siteId, ctx.siteId), eq(users.status, 'active')))
    .all()
    .map((u) => u.id)
    .filter((uid) => {
      const a = accessOf(ctx, uid)
      return a?.isOperator === true || a?.role === 'admin'
    })
}

/**
 * The `backup` job. On site #1 it backs up the whole install; on any other site it does nothing (old queued jobs from
 * per-site backups drain harmlessly). A failed or skipped run makes the job fail too and notifies admins and operators.
 */
export function createBackupHandler(opts: { legacy: () => { siteId: string; paths: SitePaths; sqlite?: Database.Database } | null; dataRoot: () => string; appVersion: () => string }): JobHandler {
  return {
    async run(ctx, job) {
      if (demoMode()) return { skipped: 'Backups are off on the public demo.' }
      const legacy = opts.legacy()
      if (!legacy || legacy.siteId !== ctx.siteId) return { skipped: 'Backups run install-wide from site #1.' }
      const install = maybeInstallOf(ctx)
      if (!install) throw new Error('This site has no install database, so it cannot be backed up.')
      const run = await performInstallBackup({ install, legacy, dataRoot: opts.dataRoot(), appVersion: opts.appVersion(), trigger: (job.payload as { reason?: string }).reason === 'manual' ? 'manual' : 'schedule' })
      if (run.state !== 'ok') throw new Error(`Backup ${run.state}: ${run.reason ?? ''}`.trim())
      return { runId: run.id, state: run.state, path: run.path, bytes: run.bytes }
    },
    onFinalFailure(ctx, _job, error) {
      const message = error instanceof Error ? error.message : String(error)
      const ids = operatorsToNotify(ctx)
      if (ids.length) notify(ctx, ids, 'backup_failed', `The backup did not complete. ${message}`)
    },
  }
}
