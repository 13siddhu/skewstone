// Optional per-user TOTP. The secret lives in one encrypted JSON blob on the row the login path already reads:
// users.totp on a single-site install, identities.totp when multisite is on. Writes update both when both exist.
import { and, eq } from 'drizzle-orm'
import type Database from 'better-sqlite3'
import { users } from '../db/schema'
import { audit } from './audit'
import { decryptSecret, encryptSecret, secretKeyFromEnv, verifyPassword } from './auth'
import type { ActingAs, ServiceCtx } from './context'
import { demoMode } from './demo-mode'
import { AppError, forbidden, notFound } from './errors'
import { maybeInstallOf } from './install-db'
import { accessOf } from './people-access'
import { useMultisite } from './multisite/state'
import {
  CHALLENGE_TTL_MS,
  generateRecoveryCodes,
  generateSecret,
  hashRecovery,
  otpauthUri,
  readChallenge,
  recoveryMatches,
  signChallenge,
  verifyTotp,
  type ChallengePayload,
} from './totp'

interface TotpBlob {
  pending?: string
  secret?: string
  lastStep?: number
  recovery?: string[]
}

type Store = ChallengePayload['store']

function key(): Buffer {
  return secretKeyFromEnv(process.env.SITEBUILDER_SECRET_KEY)
}

function installDb(ctx: ServiceCtx): Database.Database | null {
  return useMultisite()?.install ?? maybeInstallOf(ctx)
}

export function activeStore(): Store {
  return useMultisite() ? 'identity' : 'user'
}

function seal(blob: TotpBlob | null): string | null {
  if (!blob) return null
  return encryptSecret(key(), JSON.stringify(blob))
}

function open(raw: string | null): TotpBlob | null {
  if (!raw) return null
  let text: string
  try {
    text = decryptSecret(key(), raw)
  } catch {
    throw new AppError('not_set_up', 'Two-factor sign-in cannot be read with this SITEBUILDER_SECRET_KEY.')
  }
  try {
    const blob = JSON.parse(text) as TotpBlob
    if (!blob || typeof blob !== 'object') return null
    return blob
  } catch {
    throw new AppError('not_set_up', 'Two-factor sign-in cannot be read with this SITEBUILDER_SECRET_KEY.')
  }
}

/** True when the ciphertext is an enabled secret. Unreadable ciphertext counts as on, so it can be reset. */
export function totpEnabledFlag(raw: string | null | undefined): boolean {
  if (!raw) return false
  try {
    return !!open(raw)?.secret
  } catch {
    return true
  }
}

function readRaw(ctx: ServiceCtx, userId: string, store: Store): string | null {
  if (store === 'identity') {
    const install = installDb(ctx)
    if (!install) return null
    const row = install.prepare('SELECT totp FROM identities WHERE id = ?').get(userId) as { totp: string | null } | undefined
    return row?.totp ?? null
  }
  return ctx.db.select({ totp: users.totp }).from(users).where(and(eq(users.id, userId), eq(users.siteId, ctx.siteId))).get()?.totp ?? null
}

function writeBoth(ctx: ServiceCtx, userId: string, raw: string | null): void {
  ctx.db.update(users).set({ totp: raw }).where(eq(users.id, userId)).run()
  const install = installDb(ctx)
  if (!install) return
  const exists = install.prepare('SELECT 1 FROM identities WHERE id = ?').get(userId)
  if (exists) install.prepare('UPDATE identities SET totp = ? WHERE id = ?').run(raw, userId)
}

function actorFor(ctx: ServiceCtx, userId: string): ActingAs {
  return { id: userId, ...(accessOf(ctx, userId) ?? { role: 'none' as const, isOperator: false }) }
}

function emailOf(ctx: ServiceCtx, userId: string): string | null {
  const user = ctx.db.select({ email: users.email }).from(users).where(eq(users.id, userId)).get()
  if (user) return user.email
  const install = installDb(ctx)
  const row = install?.prepare('SELECT email FROM identities WHERE id = ?').get(userId) as { email: string } | undefined
  return row?.email ?? null
}

function passwordHashOf(ctx: ServiceCtx, userId: string): string | null {
  if (activeStore() === 'identity') {
    const install = installDb(ctx)
    const row = install?.prepare('SELECT password_hash FROM identities WHERE id = ?').get(userId) as { password_hash: string | null } | undefined
    return row?.password_hash ?? null
  }
  return ctx.db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).get()?.passwordHash ?? null
}

export function totpStatus(ctx: ServiceCtx, userId: string): { enabled: boolean } {
  return { enabled: !!open(readRaw(ctx, userId, activeStore()))?.secret }
}

export function startTotp(ctx: ServiceCtx, userId: string): { secret: string; uri: string } {
  if (demoMode()) throw forbidden('The demo cannot turn on two-factor sign-in.')
  const email = emailOf(ctx, userId)
  if (!email) throw notFound('That account')
  const existing = open(readRaw(ctx, userId, activeStore()))
  if (existing?.secret) throw new AppError('invalid_state', 'Two-factor sign-in is already on.')
  const secret = generateSecret()
  writeBoth(ctx, userId, seal({ pending: secret }))
  return { secret, uri: otpauthUri(email, secret) }
}

export function confirmTotp(ctx: ServiceCtx, userId: string, code: string): { recoveryCodes: string[] } {
  if (demoMode()) throw forbidden('The demo cannot turn on two-factor sign-in.')
  const blob = open(readRaw(ctx, userId, activeStore()))
  if (!blob?.pending) throw new AppError('invalid_state', 'Start two-factor sign-in first.')
  const step = verifyTotp(blob.pending, code.replace(/\s/g, ''), ctx.now(), null)
  if (step == null) throw new AppError('validation_failed', 'That code is not right.', [{ path: 'code', message: 'That code is not right.' }])
  const recoveryCodes = generateRecoveryCodes()
  writeBoth(ctx, userId, seal({ secret: blob.pending, lastStep: step, recovery: recoveryCodes.map(hashRecovery) }))
  audit(ctx, actorFor(ctx, userId), 'auth.totp_enabled', { type: 'user', id: userId })
  return { recoveryCodes }
}

function consumeCode(blob: TotpBlob, code: string, now: Date): { step: number | null; recovery: boolean } {
  const normalized = code.replace(/[\s-]/g, '')
  let step: number | null = null
  if (blob.secret && /^\d{6}$/.test(normalized)) step = verifyTotp(blob.secret, normalized, now, blob.lastStep ?? null)
  let recovery = false
  if (step == null && blob.secret && blob.recovery?.length) {
    const idx = blob.recovery.findIndex((hash) => recoveryMatches(hash, normalized))
    if (idx >= 0) {
      blob.recovery.splice(idx, 1)
      recovery = true
    }
  }
  return { step, recovery }
}

export function disableTotp(ctx: ServiceCtx, userId: string, input: { password?: string; code?: string }): void {
  if (demoMode()) throw forbidden('The demo cannot change two-factor sign-in.')
  const blob = open(readRaw(ctx, userId, activeStore()))
  if (!blob?.secret && !blob?.pending) throw new AppError('invalid_state', 'Two-factor sign-in is already off.')
  if (blob?.secret) {
    const hash = passwordHashOf(ctx, userId)
    const passwordOk = !!input.password && !!hash && verifyPassword(input.password, hash)
    const used = input.code ? consumeCode(blob, input.code, ctx.now()) : { step: null, recovery: false }
    if (!passwordOk && used.step == null && !used.recovery) throw new AppError('unauthenticated', 'That password or code is not right.')
  }
  writeBoth(ctx, userId, null)
  audit(ctx, actorFor(ctx, userId), 'auth.totp_disabled', { type: 'user', id: userId })
}

export function resetTotp(ctx: ServiceCtx, actor: ActingAs, userId: string): void {
  if (actor.id === userId) throw new AppError('invalid_state', 'Turn off two-factor sign-in from your account.')
  const user = ctx.db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.siteId, ctx.siteId))).get()
  if (!user) throw notFound('That user')
  writeBoth(ctx, userId, null)
  audit(ctx, actor, 'auth.totp_reset', { type: 'user', id: userId })
}

/** Clear two-factor for an email on this site file and in install.db. True when the person exists. */
export function resetTwoFactorByEmail(ctx: ServiceCtx, email: string): boolean {
  const norm = email.trim().toLowerCase()
  const user = ctx.db.select({ id: users.id }).from(users).where(and(eq(users.email, norm), eq(users.siteId, ctx.siteId))).get()
  const install = installDb(ctx)
  const identity = install?.prepare('SELECT id FROM identities WHERE email = ?').get(norm) as { id: string } | undefined
  if (!user && !identity) return false
  if (user) ctx.db.update(users).set({ totp: null }).where(eq(users.id, user.id)).run()
  if (identity && install) install.prepare('UPDATE identities SET totp = NULL WHERE id = ?').run(identity.id)
  if (user) audit(ctx, 'system', 'auth.totp_reset', { type: 'user', id: user.id }, { via: 'cli' })
  return true
}

/** A signed challenge when this person must enter a code. Null when two-factor is off, or in the public demo. */
export function twoFactorChallenge(ctx: ServiceCtx, userId: string): { twoFactorRequired: true; challenge: string } | null {
  if (demoMode()) return null
  const store = activeStore()
  const blob = open(readRaw(ctx, userId, store))
  if (!blob?.secret) return null
  const challenge = signChallenge({ id: userId, exp: ctx.now().getTime() + CHALLENGE_TTL_MS, store }, key())
  return { twoFactorRequired: true, challenge }
}

export function personFromChallenge(ctx: ServiceCtx, challenge: string): { id: string; email: string } {
  const parsed = readChallenge(challenge, key(), ctx.now())
  if (!parsed || parsed.store !== activeStore()) throw new AppError('unauthenticated', 'That sign-in expired. Enter your password again.')
  const email = emailOf(ctx, parsed.id)
  if (!email) throw new AppError('unauthenticated', 'That sign-in expired. Enter your password again.')
  return { id: parsed.id, email }
}

/** Check the code and consume it. Throws when it is wrong; the session is created by the caller. */
export function acceptTotpCode(ctx: ServiceCtx, challenge: string, code: string): { id: string; email: string } {
  const who = personFromChallenge(ctx, challenge)
  const store = activeStore()
  const blob = open(readRaw(ctx, who.id, store))
  if (!blob?.secret) throw new AppError('unauthenticated', 'That sign-in expired. Enter your password again.')
  const used = consumeCode(blob, code, ctx.now())
  if (used.step == null && !used.recovery) {
    audit(ctx, actorFor(ctx, who.id), 'auth.totp_failed', { type: 'user', id: who.id })
    throw new AppError('unauthenticated', 'That code is not right.')
  }
  if (used.step != null) blob.lastStep = used.step
  delete blob.pending
  writeBoth(ctx, who.id, seal(blob))
  return who
}
