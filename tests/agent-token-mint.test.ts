// Tokens mint tokens (Spencer, 7 Dec 2026): an admin or operator token can create an active user and mint, rotate and
// revoke tokens, and gets a new secret back once. Never above its own rights. Multisite scoping: tests/multisite/stage6.test.ts.
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { agentTokens, auditEvents, users } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import { callOperation } from '../server/services/agent/operations'
import { authenticateAgent, createAgentToken, TOKEN_DEFAULT_EXPIRY_DAYS } from '../server/services/agent/tokens'
import { addToken, code, world, type World } from './agent-helpers'

const REASON = 'The owner asked for a publisher and their token.'
const call = (w: World, name: string, input: Record<string, unknown> = {}, agent = w.agent) => callOperation(w.ctx, agent, name, { reason: REASON, ...input }) as any
const read = (w: World, name: string, agent = w.agent) => callOperation(w.ctx, agent, name, {}) as any
const DAY = 86_400_000

function newPublisher(w: World, email = 'bot@example.org') {
  return call(w, 'invite_user', { email, name: 'Publisher Bot', role: 'publisher', active: true }).user as { id: string; status: string; role: string }
}

describe('create_token and the active-user path', () => {
  it('an admin token creates an active publisher and mints their token, which acts as the publisher', async () => {
    const w = await world()
    const created = call(w, 'invite_user', { email: 'bot@example.org', name: 'Publisher Bot', role: 'publisher', active: true })
    expect(created.user).toMatchObject({ role: 'publisher', status: 'active' })
    expect(created.inviteUrl).toBeUndefined()
    const row = w.ctx.db.select().from(users).where(eq(users.id, created.user.id)).get()!
    expect(row.status).toBe('active')
    expect(row.passwordHash).toBeNull()
    const minted = call(w, 'create_token', { name: 'Pub AI', owner_user_id: created.user.id })
    expect(minted.secret).toMatch(/^sbt_/)
    expect(minted.token.ownerUserId).toBe(created.user.id)
    expect(minted.token.access).toBe('draft')
    expect(Date.parse(minted.token.expiresAt)).toBe(w.clock.now().getTime() + TOKEN_DEFAULT_EXPIRY_DAYS * DAY)
    const signed = authenticateAgent(w.ctx, minted.secret, null)
    expect(signed.actor).toMatchObject({ id: created.user.id, role: 'publisher', isOperator: false })
    // The publisher's token cannot do admin things.
    expect(await code(() => read(w, 'list_users', signed))).toBe('forbidden')
  })

  it('mints for its own owner when no owner is given, and expires_in_days null means never', async () => {
    const w = await world()
    const minted = call(w, 'create_token', { name: 'Second laptop', expires_in_days: null })
    expect(minted.token.ownerUserId).toBe(w.admin.id)
    expect(minted.token.expiresAt).toBeNull()
  })

  it('an invited user cannot own a token; an active one can at once', async () => {
    const w = await world()
    const invited = call(w, 'invite_user', { email: 'later@example.org', name: 'Later', role: 'publisher' }).user
    expect(invited.status).toBe('invited')
    expect(await code(() => call(w, 'create_token', { name: 'x', owner_user_id: invited.id }))).toBe('validation_failed')
    const active = newPublisher(w)
    expect(await code(() => call(w, 'create_token', { name: 'x', owner_user_id: active.id }))).toBe('ok')
  })

  it('a publisher or editor token is refused, and a read-only admin token too', async () => {
    const w = await world()
    for (const owner of [w.publisher, w.editor]) {
      const t = addToken(w, { name: `${owner.role} token`, access: 'draft', ownerUserId: owner.id })
      expect(await code(() => call(w, 'create_token', { name: 'x' }, t.agent)), owner.role).toBe('forbidden')
      expect(await code(() => call(w, 'create_token', { name: 'x', owner_user_id: w.publisher.id }, t.agent)), owner.role).toBe('forbidden')
      expect(await code(() => call(w, 'rotate_token', { token_id: t.id }, t.agent)), owner.role).toBe('forbidden')
      expect(await code(() => call(w, 'invite_user', { email: `x-${owner.role}@example.org`, name: 'X', role: 'publisher', active: true }, t.agent)), owner.role).toBe('forbidden')
    }
    const readOnly = addToken(w, { name: 'Reader', access: 'read' })
    expect(await code(() => call(w, 'create_token', { name: 'x' }, readOnly.agent))).toBe('forbidden')
  })
})

describe('no escalation above the caller', () => {
  it('an admin token cannot mint or rotate for an operator; an operator token can', async () => {
    const w = await world()
    const op = createUser(w.ctx, { email: 'op@example.org', name: 'Op', role: 'admin', isOperator: true, password: 'a-long-test-password' }).user
    expect(await code(() => call(w, 'create_token', { name: 'x', owner_user_id: op.id }))).toBe('forbidden')
    const opActor = { id: op.id, role: 'admin' as const, isOperator: true }
    expect(await code(() => createAgentToken(w.ctx, w.admin, { name: 'x', ownerUserId: op.id }))).toBe('forbidden')
    const made = createAgentToken(w.ctx, opActor, { name: 'Op token', access: 'draft' })
    const opToken = { id: made.token.id, agent: authenticateAgent(w.ctx, made.secret, null) }
    expect(await code(() => call(w, 'rotate_token', { token_id: opToken.id }))).toBe('forbidden')
    expect(await code(() => call(w, 'create_token', { name: 'x', owner_user_id: op.id }, opToken.agent))).toBe('ok')
    expect(await code(() => call(w, 'create_token', { name: 'x', owner_user_id: w.admin2.id }))).toBe('ok')
  })

  it('carries the caller\'s deny rules and address list over, and never outlives the caller', async () => {
    const w = await world([{ label: 'No people changes', actions: ['manage_settings'], result: 'deny' }], { expiresAt: '2026-11-27T00:00:00.000Z' })
    w.ctx.db.update(agentTokens).set({ ipAllow: ['203.0.113.0/24'] }).where(eq(agentTokens.id, w.tokenId)).run()
    const signed = authenticateAgent(w.ctx, w.secret, '203.0.113.9')
    const minted = callOperation(w.ctx, signed, 'create_token', { name: 'Child', owner_user_id: w.admin2.id, reason: REASON }) as any
    expect(minted.token.rules.map((r: any) => r.label)).toEqual(['No people changes'])
    expect(minted.token.ipAllow).toEqual(['203.0.113.0/24'])
    expect(minted.token.expiresAt).toBe('2026-11-27T00:00:00.000Z')
  })

  it('a token held back by deny rules may rotate only itself', async () => {
    const w = await world([{ label: 'No settings', actions: ['manage_settings'], result: 'deny' }])
    const other = addToken(w, { name: 'Wide', access: 'draft', ownerUserId: w.admin2.id })
    expect(await code(() => call(w, 'rotate_token', { token_id: other.id }))).toBe('forbidden')
    expect(await code(() => call(w, 'rotate_token', { token_id: w.tokenId }))).toBe('ok')
  })

  it('an owner deny rule on manage_tokens closes create_token and rotate_token', async () => {
    const w = await world([{ label: 'No tokens', actions: ['manage_tokens'], result: 'deny' }])
    expect(await code(() => call(w, 'create_token', { name: 'x' }))).toBe('rule_denied')
    expect(await code(() => call(w, 'rotate_token', { token_id: w.tokenId }))).toBe('rule_denied')
  })
})

describe('expiry, rotate and revoke', () => {
  it('refuses a minted token once it expires', async () => {
    const w = await world()
    const minted = call(w, 'create_token', { name: 'Short', expires_in_days: 1 })
    expect(authenticateAgent(w.ctx, minted.secret, null)).toBeTruthy()
    w.clock.advance(DAY + 1000)
    expect(await code(() => authenticateAgent(w.ctx, minted.secret, null))).toBe('unauthenticated')
    expect(await code(() => call(w, 'rotate_token', { token_id: minted.token.id }))).toBe('invalid_state')
  })

  it('refuses a default-expiry token after 90 days', async () => {
    const w = await world()
    const minted = call(w, 'create_token', { name: 'Default' })
    w.clock.advance(TOKEN_DEFAULT_EXPIRY_DAYS * DAY - 1000)
    expect(authenticateAgent(w.ctx, minted.secret, null)).toBeTruthy()
    w.clock.advance(2000)
    expect(await code(() => authenticateAgent(w.ctx, minted.secret, null))).toBe('unauthenticated')
  })

  it('rotate returns a new secret once and stops the old one; revoke stops it for good', async () => {
    const w = await world()
    const pub = newPublisher(w)
    const minted = call(w, 'create_token', { name: 'Pub AI', owner_user_id: pub.id })
    const rotated = call(w, 'rotate_token', { token_id: minted.token.id })
    expect(rotated.secret).not.toBe(minted.secret)
    expect(rotated.token.id).toBe(minted.token.id)
    expect(rotated.token.expiresAt).toBe(minted.token.expiresAt)
    expect(await code(() => authenticateAgent(w.ctx, minted.secret, null))).toBe('unauthenticated')
    expect(authenticateAgent(w.ctx, rotated.secret, null).actor.id).toBe(pub.id)
    call(w, 'revoke_token', { token_id: minted.token.id })
    expect(await code(() => authenticateAgent(w.ctx, rotated.secret, null))).toBe('unauthenticated')
    expect(await code(() => call(w, 'rotate_token', { token_id: minted.token.id }))).toBe('invalid_state')
    expect(JSON.stringify(read(w, 'list_tokens'))).not.toContain(rotated.secret)
  })
})

describe('audit', () => {
  it('records user creation, minting, rotation and revocation with the acting token, and never a secret', async () => {
    const w = await world()
    const pub = newPublisher(w)
    const minted = call(w, 'create_token', { name: 'Pub AI', owner_user_id: pub.id })
    const rotated = call(w, 'rotate_token', { token_id: minted.token.id })
    call(w, 'revoke_token', { token_id: minted.token.id })
    const rows = w.ctx.db.select().from(auditEvents).all()
    for (const action of ['user.created', 'agent.token.created', 'agent.token.regenerated', 'agent.token.revoked']) {
      const row = rows.find((r) => r.action === action && r.actorType === 'agent')
      expect(row, action).toBeTruthy()
      expect(row!.actorId, action).toBe(w.admin.id)
      expect((row!.details as any).agent.tokenId, action).toBe(w.tokenId)
    }
    expect(rows.find((r) => r.action === 'agent.token.created' && r.actorType === 'agent')!.details).toMatchObject({ ownerUserId: pub.id, access: 'draft' })
    const tools = rows.filter((r) => r.action === 'agent.tool').map((r) => (r.details as any).tool)
    expect(tools).toEqual(expect.arrayContaining(['invite_user', 'create_token', 'rotate_token', 'revoke_token']))
    const all = JSON.stringify(rows)
    expect(all).not.toContain(minted.secret)
    expect(all).not.toContain(rotated.secret)
    expect(all).not.toContain(minted.secret.slice(8))
    // Only the hash is stored.
    const stored = w.ctx.db.select().from(agentTokens).where(eq(agentTokens.id, minted.token.id)).get()!
    expect(JSON.stringify(stored)).not.toContain(rotated.secret)
  })
})
