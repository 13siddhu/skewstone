// Use case 1 (Spencer, 1 Dec 2026): Kate in marketing, a Publisher, builds a landing page through ChatGPT + the
// Skewstone MCP. Spec: /workspace/skewstone-worklist/use-cases.md and product-brief.md (21:11 ladder, 21:12 publish).
//
// Merged onto main 2 Dec 2026 with Spencer's decisions: the ladder is Operator (flag) > Admin > Editor > Publisher
// (approvers became admins), no confirm_url (a page just needs an address, any address), main's tools.
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { agentTokens, pages } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import { callOperation } from '../server/services/agent/operations'
import { authenticateAgent, createAgentToken } from '../server/services/agent/tokens'
import { editBrand } from '../server/services/brand'
import { applyPageOps, createPage } from '../server/services/pages'
import { publishPage } from '../server/services/publish-now'
import { updateSettings } from '../server/services/settings'
import { editSitePart } from '../server/services/site-parts'
import { editTemplate, listTemplates } from '../server/services/templates'
import { ROLES } from '../shared/roles'
import { richTextFromParagraphs } from '../shared/richtext'
import { PASSWORD_FOR_TESTS, code, drain, world, type World } from './agent-helpers'

const DOMAIN = 'flyingsquirrels.skewstone.com' // local test DB only; nothing is provisioned
const REASON = 'Kate asked for a landing page for her Facebook post'
const text = (s: string) => ({ type: 'RichText', props: { content: richTextFromParagraphs([s]) } })

type Kate = { id: string; role: any; isOperator: boolean }

async function kateWorld(role: 'publisher' | 'editor' = 'publisher') {
  const w = await world()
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
  const made = createAgentToken(w.ctx, w.admin, { name: "Kate's ChatGPT", access: 'draft' })
  w.ctx.db.update(agentTokens).set({ ownerUserId: w.kate.id }).where(eq(agentTokens.id, made.token.id)).run()
  return authenticateAgent(w.ctx, made.secret, null)
}
const asKate = (w: KW, agent: ReturnType<typeof kateToken>) => (name: string, input: Record<string, unknown>) => callOperation(w.ctx, agent, name, input) as any
const asAdmin = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any
const menuJson = (w: World) => JSON.stringify(asAdmin(w, 'get_site_part', { kind: 'menu' }))

describe('roles: Operator (flag) > Admin > Editor > Publisher', () => {
  it('the stored roles are publisher, editor and admin; approver is gone', () => {
    expect([...ROLES]).toEqual(['publisher', 'editor', 'admin'])
    expect(ROLES).not.toContain('approver' as never)
  })
})

describe('Kate as a person (Publisher) in the builder', () => {
  it('can create, edit and publish a page with no second person', async () => {
    const w = await kateWorld()
    const { page } = createPage(w.ctx, w.kate, { title: 'Spring appeal', template: 'standard' })
    applyPageOps(w.ctx, w.kate, page.id, 0, [{ op: 'add_block', block: text('Help the squirrels this spring.') }])
    publishPage(w.ctx, w.kate, page.id) // her own publish, no second person (2 Dec 2026 rule)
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
  it('an admin can mint a token owned by Kate (ownerUserId), and it acts as Kate', async () => {
    const w = await kateWorld()
    const made = createAgentToken(w.ctx, w.admin, { name: "Kate's ChatGPT", access: 'draft', ownerUserId: w.kate.id })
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
    expect(site.you.owner_role).toBe('publisher')
    expect(site.you.can_update).toEqual(expect.arrayContaining(['pages', 'unpublish_pages', 'delete_pages']))
    expect(site.you.cannot_update).toEqual(expect.arrayContaining(['settings', 'menu', 'header', 'footer', 'branding', 'templates', 'plugins', 'plugin_settings', 'users', 'embeds']))
    expect(site.you.can_update).not.toContain('menu')
  })

})

// A publisher may publish pages and may not touch the menu. An editor may do both.
describe('token owned by a publisher: menu stays closed', () => {
  it('add_menu_item is refused, not drafted for someone else', async () => {
    const w = await kateWorld('publisher')
    const call = asKate(w, kateToken(w))
    const before = menuJson(w)
    expect(await code(() => call('add_menu_item', { label: 'Spring', url: '/events', reason: REASON }))).toBe('forbidden')
    expect(menuJson(w)).toBe(before)
  })

  it('cannot sneak a menu link in with a new page', async () => {
    const w = await kateWorld('publisher')
    const call = asKate(w, kateToken(w))
    const before = menuJson(w)
    const pages = [{ title: 'Spring appeal', page_type: 'standard', slug: 'new-page-url', menu: { label: 'Spring' }, sections: [text('Hi')] }]
    expect(await code(() => call('create_pages', { pages, reason: REASON }))).toBe('forbidden')
    expect(menuJson(w)).toBe(before)
  })
})

describe('token owned by an editor: the menu is open', () => {
  it('add_menu_item drafts a link', async () => {
    const w = await kateWorld('editor')
    const call = asKate(w, kateToken(w))
    const before = menuJson(w)
    const r = call('add_menu_item', { label: 'Spring', url: '/events', reason: REASON })
    expect(r.change).toBeTruthy()
    expect(menuJson(w)).not.toBe(before)
  })
})

describe.each(['publisher', 'editor'] as const)('token owned by a %s: publish needs an address, nothing else', (role) => {
  async function draft() {
    const w = await kateWorld(role)
    const call = asKate(w, kateToken(w))
    const menuBefore = menuJson(w)
    const r = call('create_page', { title: 'Spring appeal', page_type: 'standard', slug: 'new-page-url', sections: [text('Help the squirrels this spring.')], reason: REASON })
    return { w, call, r, menuBefore }
  }

  it('the draft reply names the builder preview, not a public test address (there is no /_test/ route)', async () => {
    const { r } = await draft()
    expect(r.change).not.toHaveProperty('test_url')
    expect(r.change.draft_preview_path).toMatch(/^\/settings\/agents\/changes\//)
    expect(JSON.stringify(r)).not.toContain('/_test')
  })

  it('goes live at /new-page-url/ with no confirmation and no second person, and the menu is untouched', async () => {
    const { w, call, r, menuBefore } = await draft()
    const p = call('publish_change', { change_id: r.change.id })
    expect(p.result.published).toBe(true)
    await drain(w)
    expect(asAdmin(w, 'get_page', { path: '/new-page-url' }).page.is_live).toBe(true)
    expect(menuJson(w)).toBe(menuBefore)
  })

  it('a page with no address set cannot be published: the call errors and nothing goes live', async () => {
    const { w, call, r } = await draft()
    // No builder path leaves a page without an address, so the test blanks it in the database.
    w.ctx.db.update(pages).set({ slug: '', path: '' }).where(eq(pages.id, r.result.page_id)).run()
    let err: any
    try {
      call('publish_change', { change_id: r.change.id })
    } catch (e) {
      err = e
    }
    expect(err?.code).toBe('validation_failed')
    expect(String(err?.message)).toMatch(/no address/)
    await drain(w)
    expect(asAdmin(w, 'get_page', { page_id: r.result.page_id }).page.is_live).toBe(false)
  })
})
