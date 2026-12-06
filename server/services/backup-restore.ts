// Restore an install-wide backup folder (ADR 0028) into this install's paths: install.db, site #1's database and
// media, and every v2 site under the data root. Run with the builder stopped. The steps:
//   1. verify the folder (checksums, and the databases when the key is given or the backup is plain);
//   2. refuse to overwrite existing data unless `force`, which moves it aside to `<path>.pre-restore-<stamp>`;
//   3. check SITEBUILDER_SECRET_KEY against the backup's fingerprint, unless `withoutSecrets` drops the saved secrets;
//   4. decrypt and copy the files, open the databases (migrations run forward), then remake renditions and pages.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { INSTALL_MIGRATIONS } from '../db/install-migrations'
import type { MigrationFile } from '../db/migrate'
import { openDb } from '../db/client'
import { media, sites } from '../db/schema'
import { and, eq, isNull } from 'drizzle-orm'
import { syncEnabledPlugins } from './plugins/load'
import type { ServiceCtx } from './context'
import { linkInstall, openSiteWithInstall } from './install-db'
import { enqueueJob, runJobsOnce } from './jobs'
import { createMediaRenditionsHandler, mediaPaths } from './media'
import { openInstallDb } from './multisite/phase1'
import { v2SitePaths, type SitePaths } from './multisite/site-paths'
import { createPublishHandler, rebuildPublishedSite } from './publish'
import { createFileReleaseWriter } from './release'
import { ENCRYPTED_SUFFIX, decryptFileBytes, keyFingerprint, verifyBackup, type BackupManifest } from './backup-format'

export interface RestoreTargets {
  installDb: string
  /** Site #1 (the legacy site file). */
  legacy: Pick<SitePaths, 'db' | 'media' | 'root'>
  /** Where v2 sites live: `<dataRoot>/sites/<id>/`. */
  dataRoot: string
}

export interface RestoreOptions {
  dir: string
  targets: RestoreTargets
  siteMigrations: MigrationFile[]
  backupKey?: Buffer | null
  secretKey: Buffer | null
  force?: boolean
  withoutSecrets?: boolean
  /** Remake renditions and re-render published pages (default true). */
  render?: boolean
  now?: () => Date
  log?: (line: string) => void
}

export interface RestoreResult {
  manifest: BackupManifest
  sites: { id: string; slug: string; pages: number | null; renditions: number }[]
  movedAside: string[]
  /** Secret names dropped with `withoutSecrets`, per site slug. Re-enter them in Settings. */
  droppedSecrets: Record<string, string[]>
  notes: string[]
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

function readPlain(dir: string, rel: string, key: Buffer | null): Buffer {
  const bytes = readFileSync(join(dir, rel))
  if (!rel.endsWith(ENCRYPTED_SUFFIX)) return bytes
  if (!key) throw new Error('This backup is encrypted. Give the backup key with --backup-key-file.')
  return decryptFileBytes(key, bytes)
}

function writeDb(path: string, bytes: Buffer) {
  mkdirSync(dirname(path), { recursive: true })
  for (const x of ['-wal', '-shm']) rmSync(path + x, { force: true })
  writeFileSync(path, bytes, { mode: 0o600 })
}

export async function restoreBackup(opts: RestoreOptions): Promise<RestoreResult> {
  const log = opts.log ?? (() => {})
  const now = opts.now ?? (() => new Date())
  const key = opts.backupKey ?? null
  const v = verifyBackup(opts.dir, { backupKey: key, knownSiteMigrations: opts.siteMigrations.map((m) => m.name), knownInstallMigrations: INSTALL_MIGRATIONS.map((m) => m.name) })
  if (!v.manifest || !v.ok) throw new Error(`The backup did not verify:\n- ${v.problems.join('\n- ')}`)
  const manifest = v.manifest
  if (manifest.encryption.encrypted && !key) throw new Error('This backup is encrypted. Give the backup key with --backup-key-file.')
  log(`Verified ${basename(opts.dir)}: ${manifest.sites.length} site(s), made ${manifest.createdAt} by version ${manifest.appVersion}.`)

  // Secrets are encrypted under SITEBUILDER_SECRET_KEY inside the databases; the key itself is never in a backup.
  const secretsInBackup = manifest.sites.reduce((n, s) => n + s.secretsCount, 0)
  const keyMatches = !!opts.secretKey && !!manifest.secretKeyFingerprint && keyFingerprint(opts.secretKey, 'secrets') === manifest.secretKeyFingerprint
  if (!keyMatches && !opts.withoutSecrets && secretsInBackup > 0) {
    throw new Error(
      opts.secretKey
        ? 'SITEBUILDER_SECRET_KEY is not the key this backup was made with, so its saved secrets would not open. Set the original key, or pass --without-secrets to drop them and re-enter them after the restore.'
        : 'SITEBUILDER_SECRET_KEY is not set. Set the key this backup was made with, or pass --without-secrets.',
    )
  }

  const legacySite = manifest.sites.find((s) => s.storageRef === 'legacy')
  const plan = manifest.sites.map((s) => ({ site: s, paths: s.storageRef === 'legacy' ? opts.targets.legacy : v2SitePaths(opts.targets.dataRoot, s.id) }))
  if (manifest.sites.filter((s) => s.storageRef === 'legacy').length > 1) throw new Error('The backup lists more than one legacy site.')

  // Anything already here is moved aside with --force, never deleted.
  const occupied = [opts.targets.installDb, ...plan.map((p) => p.paths.db), ...plan.map((p) => mediaPaths(p.paths.media).originals)].filter((p) => existsSync(p))
  const v2Dirs = plan.filter((p) => p.site.storageRef === 'v2').map((p) => dirname(p.paths.db)).filter((d) => existsSync(d))
  if ((occupied.length || v2Dirs.length) && !opts.force) {
    throw new Error(`This install already has data (${[...occupied, ...v2Dirs].slice(0, 3).join(', ')}). Stop the builder and pass --force to move it aside first.`)
  }
  const aside = `.pre-restore-${stamp(now())}`
  const movedAside: string[] = []
  const moveAside = (p: string) => {
    if (!existsSync(p)) return
    renameSync(p, p + aside)
    movedAside.push(p + aside)
  }
  for (const p of [opts.targets.installDb, ...plan.filter((x) => x.site.storageRef === 'legacy').map((x) => x.paths.db)]) {
    moveAside(p)
    for (const x of ['-wal', '-shm']) moveAside(p + x)
  }
  if (legacySite) moveAside(mediaPaths(opts.targets.legacy.media).originals)
  for (const d of v2Dirs) moveAside(d)

  // Copy: install.db, then each site's database and originals.
  writeDb(opts.targets.installDb, readPlain(opts.dir, manifest.install.db, key))
  for (const { site, paths } of plan) {
    writeDb(paths.db, readPlain(opts.dir, site.db, key))
    const originals = mediaPaths(paths.media).originals
    mkdirSync(originals, { recursive: true })
    const prefix = `sites/${site.id}/media/originals/`
    for (const f of manifest.files.filter((x) => x.path.startsWith(prefix))) {
      const name = f.path.slice(prefix.length).replace(new RegExp(`${ENCRYPTED_SUFFIX.replace('.', '\\.')}$`), '')
      writeFileSync(join(originals, name), readPlain(opts.dir, f.path, key))
    }
  }
  log(`Copied ${manifest.files.length} file(s).`)

  // Open everything so migrations run forward, then drop secrets if asked.
  const droppedSecrets: Record<string, string[]> = {}
  const notes: string[] = []
  const install = openInstallDb(opts.targets.installDb)
  if (!keyMatches) {
    // The stored backup key is encrypted under the old secret key and can no longer be read.
    const cleared = install.prepare("DELETE FROM install_settings WHERE key IN ('backup.key', 'backup.key_fingerprint', 'backup.key_created_at')").run().changes
    if (cleared) notes.push('The backup key setting was cleared (it was stored under a different SITEBUILDER_SECRET_KEY). Generate a new one in Settings › Backups if you want encrypted backups.')
  }
  install.prepare("UPDATE backup_runs SET state = 'failed', reason = 'Interrupted (restored from a backup).', finished_at = ? WHERE state = 'running'").run(now().toISOString())
  const results: RestoreResult['sites'] = []
  try {
    for (const { site, paths } of plan) {
      const handle =
        site.storageRef === 'legacy'
          ? openSiteWithInstall(paths.db, opts.siteMigrations, { install, skipSessions: true })
          : (() => {
              const h = openDb(paths.db, opts.siteMigrations, { beforeAccessDrop: () => {} })
              linkInstall(h.db, install)
              return h
            })()
      try {
        if (!keyMatches) {
          const names = (handle.sqlite.prepare('SELECT name FROM secrets ORDER BY name').pluck().all() as string[])
          handle.sqlite.prepare('DELETE FROM secrets').run()
          if (names.length) droppedSecrets[site.slug] = names
        }
        // Jobs that were queued or running when the backup was made would run again against restored data.
        handle.sqlite.prepare("UPDATE jobs SET state = 'failed', last_error = 'Cancelled by restore', finished_at = ? WHERE state IN ('queued', 'running')").run(now().toISOString())
        const row = handle.db.select({ id: sites.id }).from(sites).get()
        if (!row) throw new Error(`The restored database for ${site.slug} has no site.`)
        // Enabled plugins first (as the server does on boot), or plugin sections render as missing.
        const registry = await syncEnabledPlugins(handle.db, row.id, now())
        const ctx: ServiceCtx = { db: handle.db, siteId: row.id, registry, now, paths: { ...v2SitePaths(opts.targets.dataRoot, row.id), ...paths } as SitePaths }
        let renditions = 0
        let pages: number | null = null
        if (opts.render !== false) {
          for (const m of handle.db.select({ id: media.id, kind: media.kind }).from(media).where(and(eq(media.siteId, row.id), isNull(media.deletedAt))).all()) {
            if (m.kind !== 'image') continue
            enqueueJob(ctx, 'media_renditions', { mediaId: m.id }, { createdBy: 'system' })
            renditions++
          }
          const writer = createFileReleaseWriter(paths.root, { mediaDir: paths.media })
          const handlers = { media_renditions: createMediaRenditionsHandler(paths.media), publish: createPublishHandler(writer) }
          while (await runJobsOnce(ctx, handlers, ['media', 'publish'])) {}
          pages = (await rebuildPublishedSite(ctx, writer)).pages
        }
        results.push({ id: site.id, slug: site.slug, pages, renditions })
        log(`Restored ${site.slug}: ${renditions} image set(s) remade${pages === null ? '' : `, ${pages} page(s) re-rendered`}.`)
      } finally {
        handle.sqlite.close()
      }
    }
  } finally {
    install.close()
  }
  return { manifest, sites: results, movedAside, droppedSecrets, notes: [...v.notes, ...notes] }
}

/** Read a backup key file: the base64 key on its own line. The key is never taken from the command line. */
export function readBackupKeyFile(path: string): string {
  return readFileSync(path, 'utf8').trim()
}

