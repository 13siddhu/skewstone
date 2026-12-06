// Admin reads and writes that used to live inside API route handlers. They live here so that the builder's routes, the
// builder assistant and the agent gateway all reach the same code and the same `can` check (ADR 0005, amended 2 Dec
// 2026: full equality of tools). Nothing here returns a secret: secrets are write-only.
import { accessOf } from './people-access'
import { totpEnabledFlag } from './two-factor'
import { useMultisite } from './multisite/state'
import { inviteToSite } from './multisite/invites'
import { and, desc, eq, sql } from 'drizzle-orm'
import { can, type Action } from '../../shared/roles'
import { auditEvents, notifications, users } from '../db/schema'
import { audit } from './audit'
import { secretKeyFromEnv, setSecret, USER_SECRET_NAMES } from './auth'
import { backupStatus, generateBackupKeySetting, readBackupSettings, requestBackup, requireBackupRight, saveBackupSettings } from './backup'
import { maybeInstallOf } from './install-db'
import { backupScope } from '../utils/backup-scope'
import { legacySitePaths } from './multisite/site-paths'
import { dirname } from 'node:path'
import type { ActingAs, ServiceCtx } from './context'
import { AppError, forbidden, notFound } from './errors'
import { getJob, enqueueJob } from './jobs'
import { inviteUser } from './users'
import type { Role } from '../../shared/roles'

export type UserSecretName = (typeof USER_SECRET_NAMES)[number]

/** The one permission check for admin reads and writes: the actor's own right, nothing AI-specific. */
export function requireRight(actor: ActingAs, action: Action): ActingAs {
  if (!can(actor, action)) throw forbidden()
  return actor
}

export function listUsers(ctx: ServiceCtx, actor: ActingAs) {
  requireRight(actor, 'users.manage')
  // Names and status come from the site's people; role and operator flag from install.db.
  const rows = ctx.db
    .select({ id: users.id, email: users.email, name: users.name, status: users.status, lastLoginAt: users.lastLoginAt, totp: users.totp })
    .from(users)
    .where(eq(users.siteId, ctx.siteId))
    .all()
  const ms = useMultisite()
  const identityTotp = new Map<string, string | null>()
  if (ms && rows.length) {
    const found = ms.install.prepare(`SELECT id, totp FROM identities WHERE id IN (${rows.map(() => '?').join(',')})`).all(...rows.map((r) => r.id)) as { id: string; totp: string | null }[]
    for (const row of found) identityTotp.set(row.id, row.totp)
  }
  return {
    items: rows.map((r) => {
      const { totp, ...rest } = r
      return { ...rest, ...(accessOf(ctx, r.id) ?? { role: 'none' as const, isOperator: false }), totpEnabled: totpEnabledFlag(ms ? (identityTotp.get(r.id) ?? null) : totp) }
    }),
  }
}

/** Invite a person and queue their invite email. Only an operator may set the operator flag (the service says 403 otherwise). */
export function inviteAndNotify(ctx: ServiceCtx, actor: ActingAs, input: { email: string; name: string; role: Role; isOperator?: boolean; active?: boolean }) {
  requireRight(actor, 'users.manage')
  // Multisite: on any site but #1, people live in install.db, so the invite does too (services/multisite/invites.ts).
  // There is no per-site mail path for those yet, so the admin gets the one-time link to pass on.
  const ms = useMultisite()
  if (ms && ctx.siteId !== ms.legacySiteId) {
    const r = inviteToSite(ms.install, ms.pool, ctx, actor, input)
    const origin = process.env.SITEBUILDER_ORIGIN ?? ''
    return { user: r.user, existing: r.existing, inviteUrl: r.inviteToken ? `${origin}/invite#token=${r.inviteToken}` : undefined }
  }
  const { user } = inviteUser(ctx, actor, input)
  // No raw token in the job payload: the email job mints its own invite link when it sends. An active account gets no invite.
  if (!input.active) enqueueJob(ctx, 'send_email', { kind: 'invite', userId: user.id }, { createdBy: actor.id })
  return { user: { id: user.id, email: user.email, name: user.name, role: user.role, status: user.status } }
}

/** Store a secret. Write-only: the value is never returned, logged or audited, only the name. */
export function writeSecret(ctx: ServiceCtx, actor: ActingAs, name: string, value: string) {
  requireRight(actor, 'secrets.write')
  const parsed = USER_SECRET_NAMES.find((n) => n === name)
  if (!parsed) throw new AppError('not_found', "That setting wasn't found.")
  if (!value || value.length > 4000) throw new AppError('validation_failed', 'Give a value of 1 to 4000 characters.', [{ path: 'value', message: 'Empty or too long.' }])
  let key: Buffer
  try {
    key = secretKeyFromEnv(process.env.SITEBUILDER_SECRET_KEY)
  } catch {
    throw new AppError('not_set_up', 'SITEBUILDER_SECRET_KEY is not set on the server, so secrets cannot be stored yet.')
  }
  setSecret(ctx, key, parsed, value, actor.id)
  audit(ctx, actor, 'secret.updated', { type: 'secret', id: parsed })
  return { ok: true as const }
}

export interface AuditQuery {
  targetType?: string
  targetId?: string
  actorId?: string
  page: number
  pageSize: number
}

export function listAudit(ctx: ServiceCtx, actor: ActingAs, q: AuditQuery) {
  requireRight(actor, 'audit.read')
  const where = and(
    eq(auditEvents.siteId, ctx.siteId),
    q.targetType ? eq(auditEvents.targetType, q.targetType) : undefined,
    q.targetId ? eq(auditEvents.targetId, q.targetId) : undefined,
    q.actorId ? eq(auditEvents.actorId, q.actorId) : undefined,
  )
  const total = ctx.db.select({ n: sql<number>`count(*)` }).from(auditEvents).where(where).get()?.n ?? 0
  const items = ctx.db.select().from(auditEvents).where(where).orderBy(desc(auditEvents.at)).limit(q.pageSize).offset((q.page - 1) * q.pageSize).all()
  return { items, page: q.page, pageSize: q.pageSize, total }
}

/** Status only: payloads can hold internal details. Your own jobs, or any job for operators and admins. */
export function jobStatus(ctx: ServiceCtx, actor: ActingAs, id: string) {
  const job = getJob(ctx, id)
  if (!job || (job.createdBy !== actor.id && !actor.isOperator && actor.role !== 'admin')) throw notFound('That job')
  return { id: job.id, kind: job.kind, state: job.state, attempts: job.attempts, lastError: job.lastError, runAt: job.runAt, finishedAt: job.finishedAt }
}

export function listNotificationsFor(ctx: ServiceCtx, actor: ActingAs) {
  return { items: ctx.db.select().from(notifications).where(and(eq(notifications.siteId, ctx.siteId), eq(notifications.userId, actor.id))).orderBy(desc(notifications.createdAt)).limit(50).all() }
}

// Backups are install-wide (ADR 0028): the same rights as other install settings (backups.manage; on a multisite
// install, from site #1 or as an operator). Tokens act with their owner's rights.
function backupInstall(ctx: ServiceCtx, actor: ActingAs) {
  const scope = backupScope()
  requireBackupRight(ctx, actor, useMultisite()?.legacySiteId ?? null)
  const install = scope?.install ?? maybeInstallOf(ctx)
  if (!install) throw new AppError('not_set_up', 'This builder has no install database yet.')
  return { install, scope }
}

export async function listBackups(ctx: ServiceCtx, actor: ActingAs) {
  const { install } = backupInstall(ctx, actor)
  return backupStatus(install)
}

export function startBackup(ctx: ServiceCtx, actor: ActingAs) {
  backupInstall(ctx, actor)
  const scope = backupScope()
  return requestBackup(ctx, actor, { legacyCtx: scope?.legacyCtx ?? ctx, legacySiteId: useMultisite()?.legacySiteId ?? null })
}

export function updateBackupSettings(ctx: ServiceCtx, actor: ActingAs, patch: { dir?: string | null; encrypt?: boolean }) {
  const { install, scope } = backupInstall(ctx, actor)
  const before = readBackupSettings(install)
  const legacy = scope?.legacy?.paths ?? (ctx.paths ? ctx.paths : legacySitePaths(install.name))
  const forbidden = [...new Set([scope?.dataRoot ?? dirname(install.name), dirname(legacy.db), legacy.media, legacy.root])]
  const after = saveBackupSettings(install, patch, { forbidden, now: ctx.now() })
  audit(ctx, actor, 'backup.settings_changed', { type: 'install', id: 'backups' }, { dir: [before.dir, after.dir], encrypt: [before.encrypt, after.encrypt] })
  return backupStatus(install)
}

/** Make the backup key. Returned once; the caller shows it and never stores it in the browser. */
export function createBackupKey(ctx: ServiceCtx, actor: ActingAs, opts: { replace?: boolean }) {
  const { install } = backupInstall(ctx, actor)
  let secretKey: Buffer
  try {
    secretKey = secretKeyFromEnv(process.env.SITEBUILDER_SECRET_KEY)
  } catch {
    throw new AppError('not_set_up', 'SITEBUILDER_SECRET_KEY is not set, so a backup key cannot be stored.')
  }
  const previous = readBackupSettings(install).keyFingerprint
  const made = generateBackupKeySetting(install, secretKey, { replace: opts.replace, now: ctx.now() })
  audit(ctx, actor, previous ? 'backup.key_replaced' : 'backup.key_created', { type: 'install', id: 'backups' }, { fingerprint: made.fingerprint, previous })
  return { key: made.key, fingerprint: made.fingerprint, replaced: previous }
}
