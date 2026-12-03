import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { agentCalls, agentTokens, auditEvents, reviews } from '../server/db/schema'
import { ERROR_CATALOG, callOperation } from '../server/services/agent/operations'
import * as G from '../server/services/agent/gateway'
import { adminUndoChange } from '../server/services/agent/admin'
import { authenticateAgent, createAgentToken, listAgentTokens, revokeAgentToken, setAgentsPaused, updateAgentToken } from '../server/services/agent/tokens'
import { applyPageOps, getPage, readDoc, requirePage } from '../server/services/pages'
import { createSitePart } from '../server/services/site-parts'
import { PUBLISH_ALL, SIGNUP, addToken, code, drain, world, type World } from './agent-helpers'
import { EMB, IMG } from './helpers'
import { publishPage } from '../server/services/publish-now'

const call = (w: World, name: string, input: Record<string, unknown>, agent = w.agent) => callOperation(w.ctx, agent, name, input) as any
const REASON = 'Testing the agent gateway'
const live = (w: World) => JSON.stringify(readDoc(w.ctx, requirePage(w.ctx, w.pageId).publishedVersionId!))
const draft = (w: World) => JSON.stringify(readDoc(w.ctx, requirePage(w.ctx, w.pageId).draftVersionId!))
const removeAll = (w: World, agent = w.agent, extra: Record<string, unknown> = {}) => call(w, 'remove_link', { url: SIGNUP, everywhere: true, skip_unremovable: false, reason: REASON, ...extra }, agent)

describe('tokens', () => {
  it('stores only a hash, and signs in with the secret', async () => {
    const w = await world()
    expect(w.secret).toMatch(/^sbt_/)
    const rows = w.ctx.db.select().from(agentTokens).all()
    expect(JSON.stringify(rows)).not.toContain(w.secret)
    expect(rows[0]!.secretHash).toMatch(/^[0-9a-f]{64}$/)
    expect(authenticateAgent(w.ctx, w.secret, '203.0.113.9').token.id).toBe(w.tokenId)
  })

  it('refuses wrong, revoked, expired and paused tokens, and addresses that are not allowed', async () => {
    const w = await world()
    expect(await code(() => authenticateAgent(w.ctx, null, null))).toBe('unauthenticated')
    expect(await code(() => authenticateAgent(w.ctx, 'sbt_nonsense', null))).toBe('unauthenticated')
    expect(await code(() => authenticateAgent(w.ctx, w.secret.replace(/.$/, 'x'), null))).toBe('unauthenticated')

    const ip = createAgentToken(w.ctx, w.admin, { name: 'Office only', access: 'read', ipAllow: ['203.0.113.0/24'] })
    expect(authenticateAgent(w.ctx, ip.secret, '203.0.113.50').token.id).toBe(ip.token.id)
    expect(await code(() => authenticateAgent(w.ctx, ip.secret, '198.51.100.1'))).toBe('forbidden')
    expect(await code(() => authenticateAgent(w.ctx, ip.secret, null))).toBe('forbidden')

    const short = addToken(w, { name: 'Short', access: 'read', expiresAt: new Date(w.clock.t + 3600_000).toISOString() })
    authenticateAgent(w.ctx, short.secret, null)
    w.clock.advance(2 * 3600_000)
    expect(await code(() => authenticateAgent(w.ctx, short.secret, null))).toBe('unauthenticated')

    updateAgentToken(w.ctx, w.admin, w.tokenId, { status: 'paused' })
    expect(await code(() => authenticateAgent(w.ctx, w.secret, null))).toBe('agent_paused')
    updateAgentToken(w.ctx, w.admin, w.tokenId, { status: 'active' })
    authenticateAgent(w.ctx, w.secret, null)

    setAgentsPaused(w.ctx, w.admin, true)
    expect(await code(() => authenticateAgent(w.ctx, w.secret, null))).toBe('agent_paused')
    setAgentsPaused(w.ctx, w.admin, false)

    revokeAgentToken(w.ctx, w.admin, w.tokenId)
    expect(await code(() => authenticateAgent(w.ctx, w.secret, null))).toBe('unauthenticated')
  })

  it('lets only admins manage other people\'s tokens, and never a token', async () => {
    const w = await world()
    expect(await code(() => createAgentToken(w.ctx, w.editor, { name: 'x', ownerUserId: w.admin.id }))).toBe('forbidden')
    expect(await code(() => createAgentToken(w.ctx, w.agent.actor, { name: 'x' }))).toBe('forbidden')
    expect(await code(() => createAgentToken(w.ctx, w.admin, { name: 'bad rules', rules: [{ label: 'x', actions: ['nope'], result: 'publish' }] }))).toBe('validation_failed')
    expect(await code(() => createAgentToken(w.ctx, w.admin, { name: 'bad ip', ipAllow: ['not-an-ip'] }))).toBe('validation_failed')
  })

  it('has no always-allow and no publish rules: old ones are dropped on save, and old stored switches do nothing', async () => {
    const w = await world([{ label: 'Old publish-all', actions: '*', result: 'publish' }, { label: 'Old review', actions: ['edit_css'], result: 'review' }])
    expect(listAgentTokens(w.ctx, w.admin).find((x) => x.id === w.tokenId)!.rules).toEqual([])
    // Old databases may still hold a permanent always-allow. It is cleared by migration 0008 and ignored if it is not.
    w.ctx.db.update(agentTokens).set({ alwaysAllowPermanent: true }).where(eq(agentTokens.id, w.tokenId)).run()
    const you = G.getSite(w.ctx, authenticateAgent(w.ctx, w.secret, null)).you as Record<string, unknown>
    expect(you.always_allow).toBeUndefined()
    expect(you.can_publish_by_yourself).toBeUndefined()
    expect(you.access_meaning).toMatch(/whatever they can do/)
    expect(listAgentTokens(w.ctx, w.admin)[0]).not.toHaveProperty('alwaysAllow')
  })

  it('still loses to deny rules', async () => {
    const w = await world([{ label: 'Hands off the menu', actions: '*', targets: { siteParts: ['menu'] }, result: 'deny' }])
    expect(await code(() => removeAll(w))).toBe('rule_denied')
  })
})

describe('draft first, then live as the person the token acts for', () => {
  it('keeps live untouched until published, then publishes directly: there is no review step', async () => {
    const w = await world([])
    const r = removeAll(w)
    expect(r.if_you_publish.outcome).toBe('goes_live')
    expect(r.next_steps.join(' ')).toMatch(/not a rule|suggestion/)
    expect(live(w)).toContain(SIGNUP)
    expect(draft(w)).not.toContain(SIGNUP)
    const p = call(w, 'publish_change', { change_id: r.change.id })
    expect(p.result).toEqual({ published: true })
    expect(p.change.status).toBe('publishing')
    expect(p.result.sent_for_review).toBeUndefined()
    await drain(w)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('published')
    expect(live(w)).not.toContain(SIGNUP)
  })

  it('has no request_publish, approve or review tool', async () => {
    const w = await world([])
    const r = removeAll(w)
    expect(await code(() => call(w, 'request_publish', { change_id: r.change.id, note: 'Please check' }))).toBe('not_found')
    expect(await code(() => call(w, 'approve_change', { change_id: r.change.id }))).toBe('not_found')
  })

  it('records the publish in the audit log and on the publish record, as the owner, via a token', async () => {
    const w = await world()
    const r = removeAll(w)
    call(w, 'publish_change', { change_id: r.change.id })
    const rv = w.ctx.db.select().from(reviews).all().filter((x) => x.decisionComment?.startsWith('Published by agent token'))
    expect(rv.length).toBe(2)
    expect(rv[0]!.decidedBy).toBe(`agent:${w.tokenId}`)
    expect(rv[0]!.submittedBy).toBe(w.admin.id)
    const events = w.ctx.db.select().from(auditEvents).all()
    const actions = events.map((e) => e.action)
    expect(actions).toContain('agent.change.published')
    expect(actions).toContain('agent.change.edited')
    const publishes = events.filter((e) => e.action === 'publish.requested')
    // The world's own setup published twice as people; the token's two publishes are marked via 'token'.
    expect(publishes.map((e) => (e.details as { via?: string }).via)).toEqual(['human', 'human', 'token', 'token'])
    for (const e of publishes.filter((x) => (x.details as { via?: string }).via === 'token')) expect(e.actorId).toBe(w.admin.id)
  })

  it('cannot edit a page that is being published, unless asked to skip it', async () => {
    const w = await world()
    applyPageOps(w.ctx, w.editor, w.pageId, requirePage(w.ctx, w.pageId).draftRevision, [{ op: 'set_seo', description: 'Changed by a person' }])
    publishPage(w.ctx, w.admin2, w.pageId)
    expect(await code(() => removeAll(w))).toBe('invalid_state')
    const r = removeAll(w, w.agent, { skip_blocked: true })
    expect(r.result.skipped.length).toBe(1)
    expect(r.change.targets.map((t: any) => t.type)).toEqual(['site_part'])
  })

  it('publishes the whole draft, someone else’s unpublished work included, exactly as the Publish button does', async () => {
    const w = await world(PUBLISH_ALL)
    applyPageOps(w.ctx, w.editor, w.pageId, requirePage(w.ctx, w.pageId).draftRevision, [{ op: 'set_seo', description: 'Half-finished edit by a person' }])
    const r = removeAll(w)
    expect(r.if_you_publish.outcome).toBe('goes_live')
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(live(w)).toContain('Half-finished edit by a person')
  })

  it('does not publish a change whose pages fail the submission checks', async () => {
    const w = await world(PUBLISH_ALL)
    const r = call(w, 'edit_component', { page_id: w.pageId, block_id: readDoc(w.ctx, requirePage(w.ctx, w.pageId).draftVersionId!).blocks.find((b) => b.type === 'Hero')!.id, props: { image: { media: IMG.media } }, reason: REASON })
    expect(r.problems_to_fix.length).toBeGreaterThan(0)
    expect(await code(() => call(w, 'publish_change', { change_id: r.change.id }))).toBe('validation_failed')
  })
})

describe('no never-list: an agent has exactly its owner’s access, narrowed only by deny rules', () => {
  it('treats donation forms, embeds and bound props like any other section for its owner', async () => {
    const w = await world()
    const form = call(w, 'add_component', { path: '/events', type: 'DonationEmbed', props: { embed: EMB }, reason: REASON })
    expect(form.change.status).toBe('open')
    expect(form.if_you_publish.outcome).toBe('goes_live')
    expect(draft(w)).toContain('DonationEmbed')
    const page = call(w, 'create_page', { title: 'Give', page_type: 'standard', sections: [{ type: 'DonationEmbed', props: { embed: EMB } }], reason: REASON })
    expect(page.change.status).toBe('open')
    const pages = call(w, 'create_pages', { pages: [{ title: 'Give more', page_type: 'standard', sections: [{ type: 'DonationEmbed', props: { embed: EMB } }] }], reason: REASON })
    expect(pages.change.status).toBe('open')
  })

  it('publishes a change that touches a donation form, as its owner, with the same checks as a person', async () => {
    const w = await world()
    const r = call(w, 'add_component', { path: '/events', type: 'DonationEmbed', props: { embed: EMB }, reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('published')
    expect(live(w)).toContain('DonationEmbed')
  })

  it('has no never_list error code and no never-list in get_site', async () => {
    const w = await world()
    expect(ERROR_CATALOG.map((e) => e.code)).not.toContain('never_list')
    expect(call(w, 'get_site', {})).not.toHaveProperty('never_list')
  })

  it('pauses the token after three blocked attempts in ten minutes (a deny rule here), and tells the owner', async () => {
    const w = await world([{ label: 'Hands off sections', actions: ['edit_sections'], result: 'deny' }])
    for (let i = 0; i < 3; i++) expect(await code(() => call(w, 'add_component', { path: '/events', type: 'Embed', props: {}, reason: REASON }))).toBe('rule_denied')
    expect(w.ctx.db.select().from(agentCalls).all().filter((c) => c.kind === 'violation')).toHaveLength(3)
    expect(w.ctx.db.select().from(agentTokens).where(eq(agentTokens.id, w.tokenId)).get()!.status).toBe('paused')
    expect(await code(() => authenticateAgent(w.ctx, w.secret, null))).toBe('agent_paused')
    const actions = w.ctx.db.select().from(auditEvents).all().map((e) => e.action)
    expect(actions).toContain('agent.token.auto_paused')
    expect(actions.filter((a) => a === 'agent.call.blocked')).toHaveLength(3)
  })

  it('treats a money section like any other section: drafted, then published as the owner', async () => {
    const w = await world()
    const r = call(w, 'add_component', { path: '/events', type: 'MatchBanner', props: w.ctx.registry.get('MatchBanner')!.sample, reason: REASON })
    expect(r.change.status).toBe('open')
    expect(r.if_you_publish.outcome).toBe('goes_live')
  })

  it('honours a deny rule before any draft is made', async () => {
    const w = await world([...PUBLISH_ALL, { label: 'Hands off the menu', actions: '*', targets: { siteParts: ['menu'] }, result: 'deny' }])
    expect(await code(() => removeAll(w))).toBe('rule_denied')
    expect(w.ctx.db.select().from(agentCalls).all().filter((c) => c.kind === 'violation')).toHaveLength(1)
    const onePage = call(w, 'remove_link', { url: SIGNUP, path: '/events', reason: REASON })
    expect(onePage.if_you_publish.outcome).toBe('goes_live')
  })

  it('keeps a read-only token read-only', async () => {
    const w = await world()
    const ro = addToken(w, { name: 'Reader', access: 'read' })
    expect(call(w, 'find_links', { url: SIGNUP }, ro.agent).total).toBe(3)
    expect(await code(() => removeAll(w, ro.agent))).toBe('forbidden')
    expect(await code(() => call(w, 'publish_change', { change_id: 'chg_x' }, ro.agent))).toBe('forbidden')
  })
})

describe('limits', () => {
  it('rate limits edits and says how long to wait', async () => {
    const w = await world(PUBLISH_ALL)
    createSitePart(w.ctx, 'banner', 'main', 'Banner')
    const t = addToken(w, { name: 'Slow', access: 'draft', rules: PUBLISH_ALL, limits: { writePerMinute: 2 } })
    call(w, 'set_banner', { message: 'one', reason: REASON }, t.agent)
    call(w, 'set_banner', { message: 'two', reason: REASON }, t.agent)
    const e = await code(() => call(w, 'set_banner', { message: 'three', reason: REASON }, t.agent))
    expect(e).toBe('rate_limited')
    w.clock.advance(61_000)
    call(w, 'set_banner', { message: 'three', reason: REASON }, t.agent)
  })

  it('limits publishes per hour', async () => {
    const w = await world()
    const t = addToken(w, { name: 'One an hour', access: 'draft', rules: PUBLISH_ALL, limits: { publishPerHour: 1 } })
    const a = call(w, 'edit_text', { find: 'Events', replace: 'Our events', path: '/events', reason: REASON }, t.agent)
    expect(call(w, 'publish_change', { change_id: a.change.id }, t.agent).result.published).toBe(true)
    await drain(w)
    const b = call(w, 'edit_text', { find: 'Our events', replace: 'Events', path: '/events', reason: REASON }, t.agent)
    expect(await code(() => call(w, 'publish_change', { change_id: b.change.id }, t.agent))).toBe('rate_limited')
  })
})

describe('undo and discard', () => {
  it('discards an open change and leaves the page as it was', async () => {
    const w = await world()
    const before = draft(w)
    const r = removeAll(w)
    expect(draft(w)).not.toContain(SIGNUP)
    const d = call(w, 'discard_change', { change_id: r.change.id })
    expect(d.change.status).toBe('discarded')
    expect(draft(w)).toBe(before)
    expect(await code(() => call(w, 'publish_change', { change_id: r.change.id }))).toBe('invalid_state')
    expect(await code(() => call(w, 'edit_text', { find: 'Events', replace: 'x', path: '/events', change_id: r.change.id, reason: REASON }))).toBe('invalid_state')
  })

  it('will not discard over a person’s later edit', async () => {
    const w = await world()
    const r = removeAll(w)
    applyPageOps(w.ctx, w.editor, w.pageId, requirePage(w.ctx, w.pageId).draftRevision, [{ op: 'set_seo', description: 'A person edited after the agent' }])
    expect(await code(() => call(w, 'discard_change', { change_id: r.change.id }))).toBe('conflict')
  })

  it('undoes a published change straight away, and restores the menu too', async () => {
    const w = await world()
    const r = removeAll(w)
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(live(w)).not.toContain(SIGNUP)
    const u = call(w, 'undo_change', { change_id: r.change.id, reason: 'The event is back on' })
    expect(u.result.undo_goes_live).toBe(true)
    await drain(w)
    expect(live(w)).toContain(SIGNUP)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('undone')
    expect(call(w, 'find_links', { url: SIGNUP }).total).toBe(3)
    expect(await code(() => call(w, 'undo_change', { change_id: r.change.id, reason: 'Again please' }))).toBe('invalid_state')
  })

  it('refuses an undo only when a deny rule covers undo_change', async () => {
    const w = await world([{ label: 'No undo', actions: ['undo_change'], result: 'deny' }])
    const r = removeAll(w)
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(await code(() => call(w, 'undo_change', { change_id: r.change.id, reason: 'The event is back on' }))).toBe('rule_denied')
    expect(live(w)).not.toContain(SIGNUP)
  })

  it('lets an admin undo straight away, whatever the token’s rules', async () => {
    const w = await world([{ label: 'No undo', actions: ['undo_change'], result: 'deny' }])
    const r = removeAll(w)
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    const out = adminUndoChange(w.ctx, w.admin, r.change.id, 'Claire asked for it back')
    expect(out.published).toBe(true)
    await drain(w)
    expect(live(w)).toContain(SIGNUP)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('undone')
    expect(await code(() => adminUndoChange(w.ctx, w.editor, r.change.id, 'No permission here'))).toBe('forbidden')
  })

  it('refuses to undo over later published work', async () => {
    const w = await world(PUBLISH_ALL)
    const r = removeAll(w)
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    const later = call(w, 'edit_text', { find: 'Events', replace: 'Our events', path: '/events', reason: REASON })
    call(w, 'publish_change', { change_id: later.change.id })
    await drain(w)
    expect(await code(() => call(w, 'undo_change', { change_id: r.change.id, reason: 'Put it back' }))).toBe('conflict')
  })

  it('shows a token only its own changes', async () => {
    const w = await world()
    const r = removeAll(w)
    const other = addToken(w, { name: 'Another', access: 'draft' })
    expect(await code(() => call(w, 'get_change', { change_id: r.change.id }, other.agent))).toBe('not_found')
    expect(call(w, 'list_changes', {}, other.agent).changes).toHaveLength(0)
    expect(call(w, 'list_changes', {}).changes).toHaveLength(1)
  })
})
