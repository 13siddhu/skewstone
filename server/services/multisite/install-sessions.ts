// Multisite stage 6 (ADR 0021 "one login"): with SITEBUILDER_MULTISITE=1 sign-in checks install.db identities and the
// session lives in install.db, so one cookie works on every site the person belongs to. The cookie value is a random
// token; only its sha256 is stored, as in the single-site path.
import { randomBytes } from 'node:crypto'
import type Database from 'better-sqlite3'
import { SESSION_IDLE_MS, SESSION_MAX_MS, sha256, verifyPassword } from '../auth'

export interface InstallIdentity { id: string; email: string; name: string; status: string; platformOperator: boolean }

const DUMMY = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

function row(install: Database.Database, where: string, arg: string): InstallIdentity | null {
  const r = install.prepare(`SELECT id, email, name, status, platform_operator, password_hash FROM identities WHERE ${where}`).get(arg) as
    | { id: string; email: string; name: string; status: string; platform_operator: number; password_hash: string | null }
    | undefined
  return r ? { id: r.id, email: r.email, name: r.name, status: r.status, platformOperator: r.platform_operator === 1 } : null
}

export function checkInstallLogin(install: Database.Database, email: string, password: string, now = new Date()): InstallIdentity | null {
  const r = install.prepare('SELECT id, password_hash, status FROM identities WHERE email = ?').get(email.trim().toLowerCase()) as
    | { id: string; password_hash: string | null; status: string }
    | undefined
  const ok = verifyPassword(password, r?.password_hash ?? DUMMY)
  if (!r || !ok || r.status !== 'active') return null
  install.prepare('UPDATE identities SET last_login_at = ? WHERE id = ?').run(now.toISOString(), r.id)
  return row(install, 'id = ?', r.id)
}

export function createInstallSession(install: Database.Database, identityId: string, now = new Date()): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(now.getTime() + SESSION_MAX_MS).toISOString()
  install.prepare('INSERT INTO sessions (id, identity_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha256(token), identityId, now.toISOString(), now.toISOString(), expiresAt)
  return { token, expiresAt }
}

/** The identity behind a session cookie, or null. Expired and idle sessions are deleted. */
export function installSessionIdentity(install: Database.Database, token: string | undefined, now = new Date()): InstallIdentity | null {
  if (!token) return null
  const id = sha256(token)
  const s = install.prepare('SELECT identity_id, last_seen_at, expires_at FROM sessions WHERE id = ?').get(id) as
    | { identity_id: string; last_seen_at: string; expires_at: string }
    | undefined
  if (!s) return null
  const t = now.getTime()
  if (Date.parse(s.expires_at) <= t || t - Date.parse(s.last_seen_at) > SESSION_IDLE_MS) {
    install.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    return null
  }
  const identity = row(install, 'id = ?', s.identity_id)
  if (!identity || identity.status !== 'active') return null
  if (t - Date.parse(s.last_seen_at) > 5 * 60_000) install.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), id)
  return identity
}

export function revokeInstallSession(install: Database.Database, token: string): void {
  install.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token))
}

export function revokeInstallSessionsFor(install: Database.Database, identityId: string): void {
  install.prepare('DELETE FROM sessions WHERE identity_id = ?').run(identityId)
}
