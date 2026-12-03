// AI tokens belong to a person (Spencer, 3 Dec 2026 16:35): a token acts as its owner, with the owner's role on the
// site, and stops when the owner is deactivated or loses the site. Admins issue, regenerate and revoke for anyone;
// people do it for themselves. Secrets are stored hashed and shown once.
import { randomBytes } from 'node:crypto'
import { and, desc, eq, ne } from 'drizzle-orm'
import { agentTokens, users } from '../../db/schema'
import { audit } from '../audit'
import { sha256 } from '../auth'
import { inTx, type ActingAs, type ServiceCtx } from '../context'
import { AppError, forbidden, notFound } from '../errors'
import { can } from '../../../shared/roles'
import { currentSandbox } from '../demo-sandbox'
import { createAgentToken, requireAgentToken, requireTokenAdmin, tokenSummary, TOKEN_PREFIX } from './tokens'

function requireUserTokensAccess(ctx: ServiceCtx, actor: ActingAs, userId: string) {
  if (actor.agent) throw forbidden('A token cannot manage AI tokens.')
  if (userId !== actor.id && !can(actor, 'settings.manage')) throw forbidden('Only admins can manage other people\'s AI tokens.')
  const user = ctx.db.select().from(users).where(and(eq(users.id, userId), eq(users.siteId, ctx.siteId))).get()
  if (!user) throw notFound('That user')
  return user
}

/** A person's tokens that are not revoked, newest first. Metadata only. */
export function listUserTokens(ctx: ServiceCtx, actor: ActingAs, userId: string) {
  requireUserTokensAccess(ctx, actor, userId)
  return ctx.db
    .select()
    .from(agentTokens)
    .where(and(eq(agentTokens.siteId, ctx.siteId), eq(agentTokens.ownerUserId, userId), ne(agentTokens.status, 'revoked')))
    .orderBy(desc(agentTokens.createdAt))
    .all()
    .map((t) => tokenSummary(t, ctx.now()))
}

/** Issue a token for a person. Draft access (their role, drafts and publish as they could) unless read is asked for. */
export function issueUserToken(ctx: ServiceCtx, actor: ActingAs, userId: string, input: { name?: string; access?: 'read' | 'draft' }) {
  const user = requireUserTokensAccess(ctx, actor, userId)
  if (user.status !== 'active') throw new AppError('invalid_state', 'This person is deactivated. Reactivate them first.')
  return createAgentToken(ctx, actor, { name: (input.name?.trim() || `${user.name}'s AI`).slice(0, 80), access: input.access ?? 'draft', ownerUserId: userId, rules: [] } as never)
}

/** New secret for the same token: the old one stops at once; name, access, rules and limits stay. */
export function regenerateAgentToken(ctx: ServiceCtx, actor: ActingAs, id: string) {
  const token = requireAgentToken(ctx, id)
  requireTokenAdmin(actor, token)
  if (actor.agent) throw forbidden('A token cannot regenerate a token: its secret would be shown to the AI.')
  if (token.status === 'revoked') throw new AppError('invalid_state', 'This token was revoked. Issue a new one.')
  if (currentSandbox()) throw new AppError('invalid_state', 'Demo tokens cannot be regenerated. Make a new one.')
  const secret = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  inTx(ctx, () => {
    ctx.db.update(agentTokens).set({ secretHash: sha256(secret), prefix: secret.slice(0, TOKEN_PREFIX.length + 4), lastUsedAt: null, lastUsedIp: null }).where(eq(agentTokens.id, id)).run()
    audit(ctx, actor, 'agent.token.regenerated', { type: 'agent_token', id }, { name: token.name, ownerUserId: token.ownerUserId })
  })
  return { token: tokenSummary(requireAgentToken(ctx, id), ctx.now()), secret }
}

/** "Token name (Owner name)" by token id, for the activity and changes lists. */
export function tokenLabels(ctx: ServiceCtx): Map<string, string> {
  const owners = new Map(ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.siteId, ctx.siteId)).all().map((u) => [u.id, u.name]))
  return new Map(
    ctx.db
      .select({ id: agentTokens.id, name: agentTokens.name, owner: agentTokens.ownerUserId })
      .from(agentTokens)
      .where(eq(agentTokens.siteId, ctx.siteId))
      .all()
      .map((t) => [t.id, owners.get(t.owner) ? `${t.name} (${owners.get(t.owner)})` : t.name]),
  )
}
