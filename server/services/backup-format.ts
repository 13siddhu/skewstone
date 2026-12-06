// The on-disk backup format (ADR 0028): one folder per run, a manifest of every file with its size and sha256, a
// `manifest.sha256` and a `SHA256SUMS` that `sha256sum -c` understands. Optional encryption is per file with a dedicated
// backup key; hashes are always of the bytes on disk, so a backup can be checked without the key.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import Database from 'better-sqlite3'

export const BACKUP_FORMAT = 2
export const BACKUP_DIR_PATTERN = /^backup-(\d{8}T\d{6})Z$/
export const PARTIAL_SUFFIX = '.partial'
export const ENCRYPTED_SUFFIX = '.enc'
const FILE_MAGIC = Buffer.from('SKB1')

export interface ManifestFile {
  path: string
  size: number
  sha256: string
}

export interface ManifestSite {
  id: string
  slug: string
  name: string
  storageRef: 'legacy' | 'v2'
  status: string
  /** Path of the site database inside the backup (with `.enc` when encrypted). */
  db: string
  /** The last migration applied to that database when it was snapshotted. */
  schema: string | null
  integrity: string
  mediaCount: number
  /** Live media rows whose original file was not found. Reported, not fatal. */
  missingOriginals: number
  secretsCount: number
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT
  createdAt: string
  appVersion: string
  install: { db: string; schema: string | null; integrity: string }
  sites: ManifestSite[]
  encryption: { encrypted: boolean; algorithm: 'aes-256-gcm' | null; keyFingerprint: string | null }
  /** Fingerprint of SITEBUILDER_SECRET_KEY, so a restore can tell whether the secrets inside the databases will open. */
  secretKeyFingerprint: string | null
  files: ManifestFile[]
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function sha256File(path: string): string {
  return sha256Hex(readFileSync(path))
}

/** A short, non-reversible fingerprint of a 32-byte key. Safe to show and to store in a manifest. */
export function keyFingerprint(key: Buffer, label: 'backup' | 'secrets'): string {
  return createHmac('sha256', key).update(`skewstone-${label}-key-fingerprint-v1`).digest('hex').slice(0, 16)
}

/** A key from its base64 text (as shown once in Settings, or read from a key file). */
export function parseBackupKey(text: string): Buffer {
  const key = Buffer.from(text.trim(), 'base64')
  if (key.length !== 32) throw new Error('That is not a Skewstone backup key (expected 32 bytes, base64).')
  return key
}

export function generateBackupKey(): Buffer {
  return randomBytes(32)
}

export function encryptFileBytes(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([FILE_MAGIC, iv, cipher.getAuthTag(), data])
}

export function decryptFileBytes(key: Buffer, stored: Buffer): Buffer {
  if (stored.length < 32 || !stored.subarray(0, 4).equals(FILE_MAGIC)) throw new Error('Not an encrypted backup file.')
  const decipher = createDecipheriv('aes-256-gcm', key, stored.subarray(4, 16))
  decipher.setAuthTag(stored.subarray(16, 32))
  return Buffer.concat([decipher.update(stored.subarray(32)), decipher.final()])
}

export function backupDirName(at: Date): string {
  return `backup-${at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
}

export function dateFromBackupDir(name: string): Date | null {
  const m = name.match(BACKUP_DIR_PATTERN)
  if (!m) return null
  const s = m[1]!
  const at = new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`)
  return Number.isNaN(at.getTime()) ? null : at
}

/** Every regular file under `dir`, as forward-slash paths relative to it. */
export function listFiles(dir: string, base = dir): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...listFiles(full, base))
    else if (st.isFile()) out.push(relative(base, full).split(sep).join('/'))
  }
  return out.sort()
}

/** Write manifest.json, manifest.sha256 and SHA256SUMS for a finished staging folder. */
export function sealManifest(dir: string, manifest: Omit<BackupManifest, 'files'>): BackupManifest {
  const files = listFiles(dir)
    .filter((p) => !['manifest.json', 'manifest.sha256', 'SHA256SUMS'].includes(p))
    .map((path) => {
      const full = join(dir, path)
      return { path, size: statSync(full).size, sha256: sha256File(full) }
    })
  const full: BackupManifest = { ...manifest, files }
  const text = JSON.stringify(full, null, 2) + '\n'
  writeFileSync(join(dir, 'manifest.json'), text, { mode: 0o600 })
  const manifestHash = sha256Hex(text)
  writeFileSync(join(dir, 'manifest.sha256'), `${manifestHash}  manifest.json\n`, { mode: 0o600 })
  const sums = [...files.map((f) => `${f.sha256}  ${f.path}`), `${manifestHash}  manifest.json`].join('\n') + '\n'
  writeFileSync(join(dir, 'SHA256SUMS'), sums, { mode: 0o600 })
  return full
}

export function lastMigration(sqlite: Database.Database): string | null {
  const has = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__migrations'").get()
  if (!has) return null
  return (sqlite.prepare('SELECT name FROM __migrations ORDER BY name DESC LIMIT 1').pluck().get() as string | undefined) ?? null
}

export function integrityOf(path: string): { integrity: string; schema: string | null } {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    const integrity = String(db.prepare('PRAGMA integrity_check').pluck().get())
    return { integrity, schema: lastMigration(db) }
  } finally {
    db.close()
  }
}

export interface VerifyOptions {
  /** The backup key, when the backup is encrypted and the contents should be opened too. */
  backupKey?: Buffer | null
  /** Migration names this app knows. A backup with a schema outside these was made by a newer version. */
  knownSiteMigrations?: string[]
  knownInstallMigrations?: string[]
}

export interface VerifyResult {
  ok: boolean
  problems: string[]
  notes: string[]
  manifest: BackupManifest | null
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Check a backup folder. Hashes and sizes need no key; opening the databases of an encrypted backup does. */
export function verifyBackup(dir: string, opts: VerifyOptions = {}): VerifyResult {
  const problems: string[] = []
  const notes: string[] = []
  const fail = (manifest: BackupManifest | null = null): VerifyResult => ({ ok: false, problems, notes, manifest })
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    problems.push(`${dir} is not a folder.`)
    return fail()
  }
  if (dir.endsWith(PARTIAL_SUFFIX)) problems.push('This is an unfinished backup (.partial).')
  const manifestPath = join(dir, 'manifest.json')
  if (!existsSync(manifestPath)) {
    problems.push('manifest.json is missing.')
    return fail()
  }
  const manifestBytes = readFileSync(manifestPath)
  const sealPath = join(dir, 'manifest.sha256')
  if (!existsSync(sealPath)) problems.push('manifest.sha256 is missing.')
  else {
    const expected = readFileSync(sealPath, 'utf8').trim().split(/\s+/)[0]
    if (expected !== sha256Hex(manifestBytes)) problems.push('manifest.json does not match manifest.sha256 (the manifest was changed or damaged).')
  }
  let manifest: BackupManifest
  try {
    manifest = readJson(manifestPath) as BackupManifest
  } catch {
    problems.push('manifest.json is not valid JSON.')
    return fail()
  }
  if (manifest.format !== BACKUP_FORMAT) {
    problems.push(`Backup format ${String(manifest.format)} is not supported by this version (expected ${BACKUP_FORMAT}).`)
    return fail(manifest)
  }
  if (!Array.isArray(manifest.files) || !Array.isArray(manifest.sites) || !manifest.install) {
    problems.push('manifest.json is missing its file or site list.')
    return fail(manifest)
  }

  // SHA256SUMS must agree with the manifest and with the files.
  const sumsPath = join(dir, 'SHA256SUMS')
  const sums = new Map<string, string>()
  if (!existsSync(sumsPath)) problems.push('SHA256SUMS is missing.')
  else {
    for (const line of readFileSync(sumsPath, 'utf8').split('\n')) {
      if (!line.trim()) continue
      const m = line.match(/^([0-9a-f]{64}) {2}(.+)$/)
      if (!m) {
        problems.push(`SHA256SUMS has a line that is not "<sha256>  <path>": ${line.slice(0, 80)}`)
        continue
      }
      sums.set(m[2]!, m[1]!)
    }
    if (sums.get('manifest.json') && sums.get('manifest.json') !== sha256Hex(manifestBytes)) problems.push('SHA256SUMS disagrees with manifest.json.')
  }

  const listed = new Set<string>()
  for (const f of manifest.files) {
    listed.add(f.path)
    if (f.path.includes('..') || f.path.startsWith('/')) {
      problems.push(`Unsafe path in the manifest: ${f.path}`)
      continue
    }
    const full = join(dir, f.path)
    if (!existsSync(full)) {
      problems.push(`Missing file: ${f.path}`)
      continue
    }
    const size = statSync(full).size
    if (size !== f.size) problems.push(`Wrong size for ${f.path}: ${size} bytes, the manifest says ${f.size}.`)
    else if (sha256File(full) !== f.sha256) problems.push(`Checksum mismatch for ${f.path}.`)
    if (sums.size && sums.get(f.path) !== f.sha256) problems.push(`SHA256SUMS disagrees with the manifest for ${f.path}.`)
  }
  for (const p of listFiles(dir)) {
    if (!listed.has(p) && !['manifest.json', 'manifest.sha256', 'SHA256SUMS'].includes(p)) notes.push(`Extra file not in the manifest (ignored): ${p}`)
  }

  // Schema: a backup from a newer version cannot be restored here.
  const newer = (name: string | null, known?: string[]) => !!name && !!known && !known.includes(name)
  if (newer(manifest.install.schema, opts.knownInstallMigrations)) problems.push(`install.db was made by a newer version (schema ${manifest.install.schema}).`)
  for (const s of manifest.sites) {
    if (newer(s.schema, opts.knownSiteMigrations)) problems.push(`Site ${s.slug} was made by a newer version (schema ${s.schema}).`)
  }

  // Open the databases: directly when plain, through a temp copy when encrypted and the key was given.
  const dbs = [{ label: 'install.db', path: manifest.install.db, known: opts.knownInstallMigrations }, ...manifest.sites.map((s) => ({ label: `site ${s.slug}`, path: s.db, known: opts.knownSiteMigrations }))]
  const encrypted = manifest.encryption?.encrypted === true
  let tmp: string | null = null
  try {
    if (encrypted) {
      if (!opts.backupKey) {
        notes.push('Encrypted backup: checksums checked; give the backup key to open and check the databases too.')
        return { ok: problems.length === 0, problems, notes, manifest }
      }
      if (keyFingerprint(opts.backupKey, 'backup') !== manifest.encryption.keyFingerprint) {
        problems.push('That backup key does not match this backup (fingerprint differs). Older backups need the key that made them.')
        return fail(manifest)
      }
      tmp = mkdtempSync(join(tmpdir(), 'skewstone-verify-'))
    }
    for (const d of dbs) {
      const full = join(dir, d.path)
      if (!existsSync(full)) continue
      let path = full
      if (encrypted && tmp) {
        try {
          path = join(tmp, `${sha256Hex(d.path).slice(0, 12)}.db`)
          writeFileSync(path, decryptFileBytes(opts.backupKey!, readFileSync(full)))
        } catch {
          problems.push(`Could not decrypt ${d.path}.`)
          continue
        }
      }
      try {
        const { integrity, schema } = integrityOf(path)
        if (integrity !== 'ok') problems.push(`${d.label}: integrity check failed (${integrity.slice(0, 120)}).`)
        if (newer(schema, d.known)) problems.push(`${d.label} was made by a newer version (schema ${schema}).`)
      } catch (error) {
        problems.push(`${d.label}: not a readable SQLite database (${error instanceof Error ? error.message.slice(0, 80) : 'error'}).`)
      }
    }
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  }
  return { ok: problems.length === 0, problems, notes, manifest }
}
