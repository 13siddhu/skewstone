// Use case 1 (Spencer, 1 Dec 2026): Kate in marketing, a Publisher, builds a landing page through ChatGPT + the
// Skewstone MCP. Spec: /workspace/skewstone-worklist/use-cases.md and product-brief.md (21:11 ladder, 21:12 publish).
//
// Test-first slice. These tests encode the use case and are expected to FAIL on main (b70c8a8) where the product
// does not do it yet. Names marked "proposed contract" pick a concrete shape the spec leaves open (field names,
// error codes); change the name, not the behaviour, if the implementation chooses differently.
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { agentTokens } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import { callOperation } from '../server/services/agent/operations'
import { authenticateAgent, createAgentToken } from '../server/services/agent/tokens'
import { editBrand } from '../server/services/brand'
import { applyPageOps, createPage } from '../server/services/pages'
import { approveReview, submitPage } from '../server/services/reviews'
import { updateSettings } from '../server/services/settings'
import { editSitePart } from '../server/services/site-parts'
import { editTemplate, listTemplates } from '../server/services/templates'
import { ROLES } from '../shared/roles'
import { richTextFromParagraphs } from '../shared/richtext'
import { PASSWORD_FOR_TESTS, code, drain, world, type World } from './agent-helpers'

const DOMAIN = 'flyingsquirrels.skewstone.com' // local test DB only; nothing is provisioned
const FINAL_URL = `https://${DOMAIN}/new-page-url/`
const REASON = 'Kate asked for a landing page for her Facebook post'
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/
const text = (s: string) => ({ type: 'RichText', props: { content: richTextFromParagraphs([s]) } })

type Kate = { id: string; role: any; isOperator: boolean }

async function kateWorld(role: 'publisher' | 'editor' = 'publisher') {
  const w = await world([])
  updateSettings(w.ctx, w.admin, { primaryDomain: DOMAIN })
  const { user } = createUser(w.ctx, { email: 'kate@example.org', name: 'Kate', role: role as any, password: PASSWORD_FOR_TESTS })
  const kate: Kate = { id: user.id, role: user.role, isOperator: false }
  return { ...w, kate }
}
type KW = Awaited<ReturnType<typeof kateWorld>>

/**
 * Kate's ChatGPT token. Minted by the admin, then (test seam) handed to Kate's account directly in the database,
 * so that "the gateway enforces the owner's role" is tested separately from "the mint API can set an owner".
 */
function kateToken(w: KW) {
  const made = createAgentToken(w.ctx, w.admin, { name: "Kate's ChatGPT", access: 'draft', rules: [] })
  w.ctx.db.update(agentTokens).set({ ownerUserId: w.kate.id }).where(eq(agentTokens.id, made.token.id)).run()
  return authenticateAgent(w.ctx, made.secret, null)
}
const asKate = (w: KW, agent: ReturnType<typeof kateToken>) => (name: string, input: Record<string, unknown>) => callOperation(w.ctx, agent, name, input) as any
const asAdmin = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any
const menuJson = (w: World) => JSON.stringify(asAdmin(w, 'get_site_part', { kind: 'menu' }))

describe('roles: the ladder keeps the old roles and adds Publisher', () => {
  it('editor, approver and admin still exist (approver is not renamed to "site admin" in this slice)', () => {
    for (const r of ['editor', 'approver', 'admin']) expect(ROLES).toContain(r)
  })

  it('Publisher is a role', () => {
    expect(ROLES).toContain('publisher')
  })
})

describe('Kate as a person (Publisher) in the builder', () => {
  it('can create, edit and publish a page with no second person', async () => {
    const w = await kateWorld()
    const { page } = createPage(w.ctx, w.kate, { title: 'Spring appeal', template: 'standard' })
    applyPageOps(w.ctx, w.kate, page.id, 0, [{ op: 'add_block', block: text('Help the squirrels this spring.') }])
    const sub = submitPage(w.ctx, w.kate, page.id)
    approveReview(w.ctx, w.kate, sub.reviewId, { versionId: sub.versionId }) // her own publish: 21:12 "without approval"
    await drain(w)
    expect(asAdmin(w, 'get_page', { page_id: page.id }).page.is_live).toBe(true)
  })

  it('cannot change templates, branding, menu/header/footer or settings', async () => {
    const w = await kateWorld()
    const tpl = listTemplates(w.ctx)[0] as any
    expect(await code(() => editTemplate(w.ctx, w.kate, tpl.id, 0, {}))).toBe('forbidden')
    expect(await code(() => editBrand(w.ctx, w.kate, 0, {}))).toBe('forbidden')
    expect(await code(() => editSitePart(w.ctx, w.kate, w.menuId, 0, {}))).toBe('forbidden')
    expect(await code(() => updateSettings(w.ctx, w.kate, { name: 'Squirrels' } as any))).toBe('forbidden')
  })
})

describe("Kate's AI token belongs to her account", () => {
  it('an admin can mint a token owned by Kate (proposed contract: ownerUserId), and it acts as Kate', async () => {
    const w = await kateWorld()
    const made = createAgentToken(w.ctx, w.admin, { name: "Kate's ChatGPT", access: 'draft', rules: [], ownerUserId: w.kate.id } as any)
    expect(made.token.ownerUserId).toBe(w.kate.id)
    const agent = authenticateAgent(w.ctx, made.secret, null)
    expect(agent.actor.id).toBe(w.kate.id)
    expect(agent.actor.role).toBe('publisher')
  })

  it('get_site tells the agent who it acts for, its role, and what it can and cannot update', async () => {
    const w = await kateWorld()
    const site = asKate(w, kateToken(w))('get_site', {})
    expect(site.site.primary_domain).toBe(DOMAIN)
    expect(site.you.acting_for_user_id).toBe(w.kate.id)
    expect(site.you.role).toBe('publisher')
    expect(site.you.can_update).toEqual(expect.arrayContaining(['pages']))
    expect(site.you.cannot_update).toEqual(expect.arrayContaining(['settings', 'menu', 'header', 'footer', 'branding', 'templates']))
    expect(site.you.can_update).not.toEqual(expect.arrayContaining(['menu']))
    expect(site.you.can_publish_by_yourself).toBe(true) // pages, after Kate confirms
  })

})

// Run as Publisher (the use case) and as Editor (a role that exists on main), so the confirm/GUID/menu gaps show up
// on main even though the Publisher role is missing. The 21:11 ladder says both may publish pages and neither may
// touch the menu.
describe.each(['publisher', 'editor'] as const)('token owned by a %s: menu stays closed', (role) => {
  it('add_menu_item is refused, not drafted for someone else', async () => {
    const w = await kateWorld(role)
    const call = asKate(w, kateToken(w))
    const before = menuJson(w)
    expect(await code(() => call('add_menu_item', { label: 'Spring', url: '/events', reason: REASON }))).toBe('forbidden')
    expect(menuJson(w)).toBe(before)
  })

  it('cannot sneak a menu link in with a new page', async () => {
    const w = await kateWorld(role)
    const call = asKate(w, kateToken(w))
    const before = menuJson(w)
    const pages = [{ title: 'Spring appeal', page_type: 'standard', slug: 'new-page-url', menu: { label: 'Spring' }, sections: [text('Hi')] }]
    expect(await code(() => call('create_pages', { pages, reason: REASON }))).toBe('forbidden')
    expect(menuJson(w)).toBe(before)
  })
})

describe.each(['publisher', 'editor'] as const)('token owned by a %s: GUID test page, then publish to /new-page-url/ only after confirm', (role) => {
  async function draft() {
    const w = await kateWorld(role)
    const call = asKate(w, kateToken(w))
    const menuBefore = menuJson(w)
    const r = call('create_page', { title: 'Spring appeal', page_type: 'standard', slug: 'new-page-url', sections: [text('Help the squirrels this spring.')], reason: REASON })
    return { w, call, r, menuBefore }
  }

  it('the draft gets a GUID test link on the configured domain, not the final address (proposed contract: change.test_url)', async () => {
    const { r } = await draft()
    expect(r.change.test_url).toMatch(new RegExp(`^https://${DOMAIN.replace(/\./g, '\\.')}/`))
    expect(r.change.test_url).toMatch(UUID)
    expect(r.change.test_url).not.toContain('/new-page-url')
  })

  it('publish without her confirmation is refused and nothing goes live (proposed code: confirmation_required)', async () => {
    const { w, call, r } = await draft()
    expect(await code(() => call('publish_change', { change_id: r.change.id }))).toBe('confirmation_required')
    expect(await code(() => call('publish_change', { change_id: r.change.id, confirm_url: `https://${DOMAIN}/somewhere-else/` }))).toBe('confirmation_required')
    await drain(w)
    expect(asAdmin(w, 'get_page', { path: '/new-page-url' }).page.is_live).toBe(false)
  })

  it('after she confirms the exact URL it goes live at /new-page-url/ with no second person, and the menu is untouched', async () => {
    const { w, call, r, menuBefore } = await draft()
    const p = call('publish_change', { change_id: r.change.id, confirm_url: FINAL_URL })
    expect(p.change.status).toBe('publishing')
    await drain(w)
    expect(asAdmin(w, 'get_page', { path: '/new-page-url' }).page.is_live).toBe(true)
    expect(menuJson(w)).toBe(menuBefore)
  })
})
