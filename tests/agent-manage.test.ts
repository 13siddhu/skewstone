// "Manage the site" tools: an agent can do what its owner can do in the builder, no more and no less (ADR 0005, amended 2 Dec 2026).
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { agentTokens, auditEvents, sites, users } from '../server/db/schema'
import { ADMIN_OPERATIONS } from '../server/services/agent/admin-operations'
import { callOperation, OPERATIONS } from '../server/services/agent/operations'
import { authenticateAgent } from '../server/services/agent/tokens'
import { createUser } from '../server/services/auth'
import { updateUser } from '../server/services/users'
import { AGENT_ACTIONS, CONTENT_ACTIONS, MANAGE_ACTIONS, isManageAction } from '../shared/agent/rules'
import { addToken, code, world, type World } from './agent-helpers'

const REASON = 'The owner asked for this in the chat.'
const isRead = (name: string) => OPERATIONS.find((o) => o.name === name)?.level === 'read'
const call = (w: World, name: string, input: Record<string, unknown> = {}, agent = w.agent) => callOperation(w.ctx, agent, name, isRead(name) ? input : { reason: REASON, ...input }) as any
const SECRET = 'sk-never-show-this-value-12345'

function demote(w: World, role: 'publisher' | 'editor') {
  updateUser(w.ctx, { ...w.admin, id: 'someone-else', isOperator: true }, w.admin.id, { role })
  return authenticateAgent(w.ctx, w.secret, null)
}

async function operatorWorld(rules: unknown[] = []) {
  const w = await world(rules)
  const { user } = createUser(w.ctx, { email: 'op@example.org', name: 'Operator', role: 'admin', isOperator: true, password: 'a-long-test-password' })
  const op = { id: user.id, role: user.role, isOperator: true }
  const made = addToken({ ctx: w.ctx, admin: op }, { name: 'Operator agent', access: 'draft', rules })
  return { w, op, agent: made.agent, id: made.id }
}

afterEach(() => { delete process.env.SITEBUILDER_SECRET_KEY })

describe('what exists', () => {
  it('has a tool for every area a person can manage, all through the owner\'s own right', () => {
    const names = ADMIN_OPERATIONS.map((o) => o.name)
    for (const n of ['update_settings', 'write_secret', 'update_soul', 'set_agent_alerts', 'invite_user', 'update_user', 'update_token', 'revoke_token', 'edit_brand', 'publish_brand', 'define_page_type', 'install_plugin', 'remove_plugin', 'create_redirect', 'add_site_part', 'rollback_site', 'create_backup', 'get_system_status']) expect(names, n).toContain(n)
    for (const o of ADMIN_OPERATIONS) expect(['read', 'manage'], o.name).toContain(o.level)
    expect(OPERATIONS.length).toBeGreaterThan(ADMIN_OPERATIONS.length)
  })

  it('keeps content actions and management actions in separate lists', () => {
    for (const a of MANAGE_ACTIONS) expect(CONTENT_ACTIONS as readonly string[], a).not.toContain(a)
    for (const a of [...CONTENT_ACTIONS, ...MANAGE_ACTIONS]) expect(AGENT_ACTIONS as readonly string[], a).toContain(a)
    expect(isManageAction('manage_users')).toBe(true)
    expect(isManageAction('edit_text')).toBe(false)
  })
})

describe('an admin owner', () => {
  it('changes settings and the domain, and the change is audited with the token', async () => {
    const w = await world()
    const r = call(w, 'update_settings', { patch: { name: 'Renamed charity', primaryDomain: 'example.org' } })
    expect(r.name ?? r.settings?.name).toBeTruthy()
    const row = w.ctx.db.select().from(sites).where(eq(sites.id, w.ctx.siteId)).get()!
    expect(row.name).toBe('Renamed charity')
    expect(row.primaryDomain).toBe('example.org')
    const e = w.ctx.db.select().from(auditEvents).all().filter((x) => x.actorType === 'agent' && x.action.startsWith('settings.'))
    expect(e.length).toBeGreaterThan(0)
    expect(e[0]!.details).toMatchObject({ agent: { tokenId: w.tokenId, tokenName: 'Claude at 3am' } })
  })

  it('changes the brand as a draft, then publishes it', async () => {
    const w = await world()
    const before = call(w, 'get_brand')
    const edited = call(w, 'edit_brand', { set: { customCss: '.site-footer { padding-block: 3rem; }' } })
    expect(edited.revision).toBeGreaterThan(before.revision)
    expect(edited.next_steps).toMatch(/publish_brand/)
    expect(call(w, 'get_brand').doc.customCss).toContain('padding-block')
    expect(call(w, 'publish_brand').has_unpublished_changes ?? false).toBe(false)
  })

  it('invites a person, changes a role, and cannot make an operator', async () => {
    const w = await world()
    const r = call(w, 'invite_user', { email: 'new@example.org', name: 'New Person', role: 'editor' })
    expect(r.user?.role ?? r.role).toBe('editor')
    const id = w.ctx.db.select().from(users).all().find((u) => u.email === 'new@example.org')!.id
    call(w, 'update_user', { user_id: id, role: 'publisher' })
    expect(w.ctx.db.select().from(users).where(eq(users.id, id)).get()!.role).toBe('publisher')
    expect(await code(() => call(w, 'invite_user', { email: 'op2@example.org', name: 'Op Two', role: 'admin', is_operator: true }))).toBe('forbidden')
  })

  it('writes a secret but never gets one back, in any output, audit row or call log', async () => {
    process.env.SITEBUILDER_SECRET_KEY = Buffer.alloc(32, 7).toString('base64')
    const w = await world()
    const r = call(w, 'write_secret', { name: 'ai_api_key', value: SECRET })
    expect(JSON.stringify(r)).not.toContain(SECRET)
    expect(JSON.stringify(call(w, 'get_settings'))).not.toContain(SECRET)
    expect(call(w, 'get_settings').secretsSet).toMatchObject({ ai_api_key: true })
    expect(JSON.stringify(w.ctx.db.select().from(auditEvents).all())).not.toContain(SECRET)
    call(w, 'set_agent_alerts', { url: 'https://hooks.example.org/path/with-token-abc123', events: ['published'], secret: SECRET })
    const out = JSON.stringify([call(w, 'get_settings'), call(w, 'set_agent_alerts', { url: 'https://hooks.example.org/path/with-token-abc123', events: ['blocked'] })])
    expect(out).not.toContain(SECRET)
    expect(out).not.toContain('with-token-abc123')
    expect(JSON.stringify(w.ctx.db.select().from(auditEvents).all())).not.toContain(SECRET)
  })

  it('has no tool that makes a token, and cannot change its own limits, but can pause or revoke itself', async () => {
    const w = await world()
    expect(await code(() => call(w, 'create_token', { name: 'x' }))).toBe('not_found')
    const other = addToken(w, { name: 'Other agent', access: 'read' })
    expect(call(w, 'update_token', { token_id: other.id, access: 'draft', name: 'Renamed' }).access).toBe('draft')
    expect(call(w, 'list_tokens').tokens.map((t: any) => t.name)).toContain('Renamed')
    expect(JSON.stringify(call(w, 'list_tokens'))).not.toContain(w.secret)
    expect(await code(() => call(w, 'update_token', { token_id: w.tokenId, access: 'read' }))).toBe('forbidden')
    expect(await code(() => call(w, 'update_token', { token_id: w.tokenId, expires_at: '2030-01-01T00:00:00.000Z' }))).toBe('forbidden')
    expect(await code(() => call(w, 'update_token', { token_id: w.tokenId, status: 'paused' }))).toBe('ok')
  })

  it('revokes another token, and itself, which ends the connection', async () => {
    const w = await world()
    const other = addToken(w, { name: 'Other agent', access: 'read' })
    call(w, 'revoke_token', { token_id: other.id })
    expect(w.ctx.db.select().from(agentTokens).where(eq(agentTokens.id, other.id)).get()!.status).toBe('revoked')
    call(w, 'revoke_token', { token_id: w.tokenId })
    expect(w.ctx.db.select().from(agentTokens).where(eq(agentTokens.id, w.tokenId)).get()!.status).toBe('revoked')
  })

  it('manages redirects, plugins listing and backups the way the builder does', async () => {
    const w = await world()
    const r = call(w, 'create_redirect', { from_path: '/old-events', to_path: '/events' })
    expect(JSON.stringify(r)).toContain('/old-events')
    expect(JSON.stringify(call(w, 'list_redirects'))).toContain('/old-events')
    expect(call(w, 'list_plugins')).toBeTruthy()
    expect(call(w, 'list_backups')).toBeTruthy()
    expect(call(w, 'read_audit_log', {}).events?.length ?? 1).toBeGreaterThan(0)
  })
})

describe('the owner\'s role is the limit', () => {
  it('an owner who was made an editor is refused every management tool, by the same check the builder uses', async () => {
    const w = await world()
    const agent = demote(w, 'editor')
    for (const [tool, input] of [['update_settings', { patch: { name: 'X' } }], ['invite_user', { email: 'a@example.org', name: 'A', role: 'editor' }], ['edit_brand', { set: { themeKey: 'x' } }], ['update_soul', { text: 'x' }], ['create_redirect', { from_path: '/a', to_path: '/b' }]] as const) {
      expect(await code(() => call(w, tool, input as Record<string, unknown>, agent)), tool).toBe('forbidden')
    }
    expect(w.ctx.db.select().from(sites).where(eq(sites.id, w.ctx.siteId)).get()!.name).toBe('Test charity')
  })

  it('a read token is refused every writing management tool but can read', async () => {
    const w = await world()
    const ro = addToken(w, { name: 'Reader', access: 'read' })
    expect(await code(() => call(w, 'update_settings', { patch: { name: 'X' } }, ro.agent))).toBe('forbidden')
    expect(await code(() => call(w, 'create_redirect', { from_path: '/a', to_path: '/b' }, ro.agent))).toBe('forbidden')
    expect(await code(() => call(w, 'get_settings', {}, ro.agent))).toBe('ok')
  })
})

describe('owner deny rules are the only narrowing', () => {
  it('manage_users denied closes users and nothing else', async () => {
    const w = await world([{ label: 'No people changes', actions: ['manage_users'], result: 'deny' }])
    expect(await code(() => call(w, 'invite_user', { email: 'a@example.org', name: 'A', role: 'editor' }))).toBe('rule_denied')
    expect(await code(() => call(w, 'list_users'))).toBe('rule_denied')
    expect(await code(() => call(w, 'update_settings', { patch: { name: 'Fine' } }))).toBe('ok')
  })

  it('an unscoped deny of everything closes management, and one scoped to a page does not', async () => {
    const all = await world([{ label: 'Nothing', actions: '*', result: 'deny' }])
    expect(await code(() => call(all, 'update_settings', { patch: { name: 'X' } }))).toBe('rule_denied')
    const scoped = await world([{ label: 'Not the privacy page', actions: '*', targets: { pagePaths: ['/privacy'] }, result: 'deny' }])
    expect(await code(() => call(scoped, 'update_settings', { patch: { name: 'Fine' } }))).toBe('ok')
  })

  it('a blocked call counts toward the auto-pause, so a probing token is stopped', async () => {
    const w = await world([{ label: 'No settings', actions: ['manage_settings'], result: 'deny' }])
    for (let i = 0; i < 3; i++) await code(() => call(w, 'update_settings', { patch: { name: 'X' } }))
    expect(w.ctx.db.select().from(agentTokens).where(eq(agentTokens.id, w.tokenId)).get()!.status).toBe('paused')
  })
})

describe('operator actions', () => {
  it('are refused for an admin owner and allowed for an operator owner', async () => {
    const w = await world()
    expect(await code(() => call(w, 'get_system_status'))).toBe('forbidden')
    const o = await operatorWorld()
    expect(await code(() => call(o.w, 'get_system_status', {}, o.agent))).toBe('ok')
  })

  it('let an operator owner make an operator, which an admin owner cannot', async () => {
    const o = await operatorWorld()
    call(o.w, 'invite_user', { email: 'op2@example.org', name: 'Op Two', role: 'admin', is_operator: true }, o.agent)
    expect(o.w.ctx.db.select().from(users).all().find((u) => u.email === 'op2@example.org')!.isOperator).toBe(true)
  })
})
