// The AI personality: an agent changes it directly, as its owner (full equality of tools, ADR 0005 amended 2 Dec 2026).
// Old proposals made before that date can still be approved or rejected by a person.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { agentSoulProposals, auditEvents, sites } from '../server/db/schema'
import { callOperation } from '../server/services/agent/operations'
import { authenticateAgent } from '../server/services/agent/tokens'
import { updateUser } from '../server/services/users'
import { approveSoulProposal, listSoulProposals, rejectSoulProposal, soulBaseHash } from '../server/services/soul-proposals'
import { getSoul, saveSoul } from '../server/services/soul'
import { AGENT_ACTIONS, MANAGE_ACTIONS } from '../shared/agent/rules'
import { readSettings } from '../shared/settings'
import { SOUL_CHAR_LIMIT } from '../shared/soul'
import { addToken, code, world, type World } from './agent-helpers'

const REASON = 'The owner asked for a warmer, shorter voice.'
const call = (w: World, name: string, input: Record<string, unknown>, agent = w.agent) => callOperation(w.ctx, agent, name, input) as any

function stored(w: World): string | null {
  return readSettings(w.ctx.db.select().from(sites).where(eq(sites.id, w.ctx.siteId)).get()!.settings).soul
}
const events = (w: World, action: string) => w.ctx.db.select().from(auditEvents).all().filter((e) => e.action === action)

/** A proposal as the old gateway stored it. Nothing creates these any more. */
function legacy(w: World, text: string, base: string | null = stored(w), at = '2026-12-01T10:00:00.000Z') {
  const id = `sp_legacy_${Math.random().toString(36).slice(2)}`
  w.ctx.db.insert(agentSoulProposals).values({ id, siteId: w.ctx.siteId, tokenId: w.tokenId, agentLabel: 'Claude at 3am', text, baseHash: soulBaseHash(base), reason: REASON, status: 'pending', createdAt: at }).run()
  return id
}

describe('update_soul', () => {
  it('changes the personality at once, as the owner, and audits the token', async () => {
    const w = await world()
    const text = 'Be warm and brief. Use British spelling.'
    const r = call(w, 'update_soul', { text, reason: REASON })
    expect(r).toMatchObject({ is_default: false, limit: SOUL_CHAR_LIMIT })
    expect(stored(w)).toBe(text)
    expect(getSoul(w.ctx).text).toBe(text)
    expect(call(w, 'get_site', {}).personality).toBe(text)
    const e = events(w, 'settings.soul.updated').at(-1)!
    expect(e.actorId).toBe(w.admin.id)
    expect(e.actorType).toBe('agent')
    expect(e.details).toMatchObject({ agent: { tokenId: w.tokenId }, isDefault: false })
    expect(events(w, 'agent.tool').at(-1)!.details).toMatchObject({ tool: 'update_soul', reason: REASON })
    // The text itself is not copied into the audit log.
    expect(JSON.stringify(e.details)).not.toContain('warm and brief')
  })

  it('accepts an empty personality (back to the default) and a long comment around a short sentence', async () => {
    const w = await world()
    const commented = call(w, 'update_soul', { text: `<!-- ${'hidden '.repeat(5000)} --> Be warm and brief.`, reason: REASON })
    expect(commented.stripped_length).toBe('Be warm and brief.'.length)
    expect(call(w, 'update_soul', { text: '<!-- only a note for people -->', reason: REASON }).stripped_length).toBe(0)
    const { DEFAULT_SOUL } = await import('../shared/soul')
    expect(call(w, 'update_soul', { text: DEFAULT_SOUL, reason: REASON }).is_default).toBe(true)
    expect(stored(w)).toBeNull()
  })

  it('refuses a read token, a short reason and text over either budget, and changes nothing', async () => {
    const w = await world()
    const ro = addToken(w, { name: 'Reader', access: 'read' })
    expect(await code(() => call(w, 'update_soul', { text: 'x', reason: REASON }, ro.agent))).toBe('forbidden')
    expect(await code(() => call(w, 'update_soul', { text: 'x', reason: 'x' }))).toBe('validation_failed')
    expect(await code(() => call(w, 'update_soul', { text: 'a'.repeat(SOUL_CHAR_LIMIT + 1), reason: REASON }))).toBe('validation_failed')
    expect(await code(() => call(w, 'update_soul', { text: 'b'.repeat(200_001), reason: REASON }))).toBe('validation_failed')
    expect(stored(w)).toBeNull()
  })

  it('is the owner\'s right: an owner who is no longer an admin is refused, like in the builder', async () => {
    const w = await world()
    updateUser(w.ctx, { ...w.admin, id: 'someone-else', role: 'admin', isOperator: true }, w.admin.id, { role: 'editor' })
    const agent = authenticateAgent(w.ctx, w.secret, null)
    expect(await code(() => call(w, 'update_soul', { text: 'x', reason: REASON }, agent))).toBe('forbidden')
    expect(() => saveSoul(w.ctx, { id: w.admin.id, role: 'editor', isOperator: false }, 'x')).toThrow()
  })

  it('is closed only by an owner deny rule, and a rule about some pages does not close it', async () => {
    const w = await world([{ label: 'Hands off settings', actions: ['manage_settings'], result: 'deny' }])
    expect(await code(() => call(w, 'update_soul', { text: 'x', reason: REASON }))).toBe('rule_denied')
    expect(stored(w)).toBeNull()
    const wide = await world([{ label: 'Nothing at all', actions: '*', result: 'deny' }])
    expect(await code(() => call(wide, 'update_soul', { text: 'x', reason: REASON }))).toBe('rule_denied')
    const scoped = await world([{ label: 'Not the privacy page', actions: '*', targets: { pagePaths: ['/privacy'] }, result: 'deny' }])
    expect(await code(() => call(scoped, 'update_soul', { text: 'Fine.', reason: REASON }))).toBe('ok')
  })

  it('has no pending-proposal field in get_site and is governed by manage_settings', async () => {
    const w = await world()
    expect(call(w, 'get_site', {})).not.toHaveProperty('soul_proposal')
    expect((AGENT_ACTIONS as readonly string[]).includes('update_soul')).toBe(false)
    expect((MANAGE_ACTIONS as readonly string[]).includes('manage_settings')).toBe(true)
  })
})

describe('old proposals (made before 2 Dec 2026) can still be decided', () => {
  it('approves onto the stored personality and records the admin and the token', async () => {
    const w = await world()
    const id = legacy(w, 'Be warm and brief.')
    const saved = approveSoulProposal(w.ctx, w.admin, id)
    expect(saved).toMatchObject({ proposalId: id, status: 'approved', text: 'Be warm and brief.', isDefault: false })
    expect(stored(w)).toBe('Be warm and brief.')
    expect(events(w, 'agent.soul.approved').at(-1)!.details).toEqual({ tokenId: w.tokenId, proposalId: id, stale: false, overwrite: false })
    expect(await code(() => approveSoulProposal(w.ctx, w.admin, id))).toBe('invalid_state')
  })

  it('rejects with a note and leaves the personality unchanged', async () => {
    const w = await world()
    const id = legacy(w, 'Be rude.')
    expect(rejectSoulProposal(w.ctx, w.admin, id, { note: 'Not our voice.' })).toMatchObject({ status: 'rejected' })
    expect(stored(w)).toBeNull()
  })

  it('refuses a stale proposal until overwrite is set', async () => {
    const w = await world()
    const id = legacy(w, 'Proposed text.', null)
    saveSoul(w.ctx, w.admin, 'Someone changed it since.')
    expect(await code(() => approveSoulProposal(w.ctx, w.admin, id))).toBe('conflict')
    expect(approveSoulProposal(w.ctx, w.admin, id, { overwrite: true }).status).toBe('approved')
  })

  it('lists pending text, and an AI session or agent acting for an admin is the admin (no AI gate); an editor is refused', async () => {
    const w = await world()
    const id = legacy(w, 'Pending text.')
    expect(listSoulProposals(w.ctx, w.admin).proposals[0]).toMatchObject({ id, text: 'Pending text.' })
    expect(await code(() => listSoulProposals(w.ctx, w.editor))).toBe('forbidden')
    expect(await code(() => listSoulProposals(w.ctx, { ...w.admin, aiSessionId: 'ai_x' }))).toBe('ok')
    expect(await code(() => listSoulProposals(w.ctx, { ...w.admin, agent: { tokenId: w.tokenId, tokenName: 'x' } }))).toBe('ok')
  })
})
