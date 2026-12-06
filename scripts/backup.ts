#!/usr/bin/env tsx
// Install-wide backups from the command line (ADR 0028). Uses the same paths and settings as the server, so on a
// Docker install run it inside the builder container:
//
//   docker compose exec builder npx tsx scripts/backup.ts run                 # back up now, then print the result
//   docker compose exec builder npx tsx scripts/backup.ts status              # settings and recent runs
//   docker compose exec builder npx tsx scripts/backup.ts set-dir /opt/skewstone/backups
//   npx tsx scripts/backup.ts verify <backup folder> [--backup-key-file FILE]
//   npx tsx scripts/backup.ts restore <backup folder> [--backup-key-file FILE] [--force] [--without-secrets] [--no-render]
//
// Restore with the builder stopped. The backup key is read from a file, never from the command line.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { INSTALL_MIGRATIONS } from '../server/db/install-migrations'
import { secretKeyFromEnv } from '../server/services/auth'
import { backupStatus, performInstallBackup, saveBackupSettings } from '../server/services/backup'
import { parseBackupKey, verifyBackup } from '../server/services/backup-format'
import { readBackupKeyFile, restoreBackup } from '../server/services/backup-restore'
import { defaultInstallPath, openSiteWithInstall } from '../server/services/install-db'
import { legacySitePaths } from '../server/services/multisite/site-paths'
import { sites } from '../server/db/schema'

const [cmd, ...rest] = process.argv.slice(2)
const flag = (name: string) => rest.includes(name)
const option = (name: string) => {
  const i = rest.indexOf(name)
  return i >= 0 ? rest[i + 1] : undefined
}
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--backup-key-file', '--encrypt'].includes(rest[i - 1]!)))[0]

const dbPath = process.env.SITEBUILDER_DB_PATH ?? '.data/sitebuilder.db'
const installPath = defaultInstallPath(dbPath)
const dataRoot = process.env.SITEBUILDER_SITES_DATA_ROOT ?? dirname(installPath)
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string

function secretKey(): Buffer | null {
  if (!process.env.SITEBUILDER_SECRET_KEY) return null
  try {
    return secretKeyFromEnv(process.env.SITEBUILDER_SECRET_KEY)
  } catch {
    console.error('SITEBUILDER_SECRET_KEY is set but not valid.')
    process.exit(2)
  }
}

function backupKey(): Buffer | null {
  const file = option('--backup-key-file')
  if (!file) return null
  try {
    return parseBackupKey(readBackupKeyFile(file))
  } catch (error) {
    console.error(`Could not read the backup key from ${file}: ${error instanceof Error ? error.message : 'error'}`)
    process.exit(2)
  }
}

function openLive() {
  const handle = openSiteWithInstall(dbPath, loadMigrationsFromDir(), { installPath, skipSessions: true })
  const site = handle.db.select({ id: sites.id }).from(sites).get()
  return { handle, siteId: site?.id ?? null }
}

const human = (n: number | null) => (n === null ? '?' : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)

switch (cmd) {
  case 'run': {
    const { handle, siteId } = openLive()
    const run = await performInstallBackup({
      install: handle.install,
      legacy: siteId ? { siteId, paths: legacySitePaths(dbPath), sqlite: handle.sqlite } : null,
      dataRoot,
      appVersion: version,
      trigger: 'cli',
    })
    console.log(`${run.state}: ${run.path ?? ''} ${run.bytes !== null ? `(${human(run.bytes)}, ${run.files} files${run.encrypted ? ', encrypted' : ''})` : ''}${run.reason ? `\n${run.reason}` : ''}`.trim())
    process.exit(run.state === 'ok' ? 0 : 1)
  }
  case 'status': {
    const { handle } = openLive()
    const s = backupStatus(handle.install)
    console.log(`Folder: ${s.settings.effectiveDir}${s.settings.dir ? '' : ' (default)'}`)
    console.log(`Encryption: ${s.settings.encrypting ? `on (key ${s.settings.keyFingerprint})` : s.settings.encrypt ? 'ticked, but no key generated (off)' : 'off'}`)
    if (s.banner) console.log(`Warning: ${s.banner.message}`)
    for (const r of s.runs.slice(0, 10)) console.log(`${r.startedAt}  ${r.state.padEnd(7)}  ${r.trigger.padEnd(8)}  ${r.path ?? r.reason ?? ''}${r.bytes !== null ? `  ${human(r.bytes)}` : ''}`)
    break
  }
  case 'set-dir': {
    if (!positional) {
      console.error('Usage: backup.ts set-dir <absolute folder> (or "default")')
      process.exit(2)
    }
    const { handle } = openLive()
    const paths = legacySitePaths(dbPath)
    const s = saveBackupSettings(handle.install, { dir: positional === 'default' ? null : positional }, { forbidden: [dataRoot, dirname(dbPath), paths.media, paths.root] })
    console.log(`Backups will be written to ${s.effectiveDir}.`)
    break
  }
  case 'verify': {
    if (!positional) {
      console.error('Usage: backup.ts verify <backup folder> [--backup-key-file FILE]')
      process.exit(2)
    }
    const v = verifyBackup(resolve(positional), { backupKey: backupKey(), knownSiteMigrations: loadMigrationsFromDir().map((m) => m.name), knownInstallMigrations: INSTALL_MIGRATIONS.map((m) => m.name) })
    for (const n of v.notes) console.log(`note: ${n}`)
    for (const p of v.problems) console.log(`problem: ${p}`)
    if (v.manifest) console.log(`${v.manifest.sites.length} site(s), ${v.manifest.files.length} files, made ${v.manifest.createdAt} by ${v.manifest.appVersion}${v.manifest.encryption.encrypted ? `, encrypted (key ${v.manifest.encryption.keyFingerprint})` : ', not encrypted'}.`)
    console.log(v.ok ? 'OK' : 'FAILED')
    process.exit(v.ok ? 0 : 1)
  }
  case 'restore': {
    if (!positional) {
      console.error('Usage: backup.ts restore <backup folder> [--backup-key-file FILE] [--force] [--without-secrets] [--no-render]')
      process.exit(2)
    }
    try {
      const r = await restoreBackup({
        dir: resolve(positional),
        targets: { installDb: installPath, legacy: legacySitePaths(dbPath), dataRoot },
        siteMigrations: loadMigrationsFromDir(),
        backupKey: backupKey(),
        secretKey: secretKey(),
        force: flag('--force'),
        withoutSecrets: flag('--without-secrets'),
        render: !flag('--no-render'),
        log: (l) => console.log(l),
      })
      for (const p of r.movedAside) console.log(`Moved aside: ${p}`)
      for (const [slug, names] of Object.entries(r.droppedSecrets)) console.log(`Dropped secrets on ${slug} (re-enter them in Settings): ${names.join(', ')}`)
      for (const n of r.notes) console.log(`note: ${n}`)
      console.log('Restore finished. Start the builder.')
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    }
    break
  }
  default:
    console.error('Usage: backup.ts run | status | set-dir <folder> | verify <folder> [--backup-key-file F] | restore <folder> [--backup-key-file F] [--force] [--without-secrets] [--no-render]')
    process.exit(2)
}
