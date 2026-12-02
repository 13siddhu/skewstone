// "Can or can't, AI is just her" (Spencer, 2 Dec 2026 ~01:20-01:37 BKK). Spec: /workspace/skewstone-worklist/product-brief.md.
// - Either a role can edit a thing or it can't. If it can, it edits AND publishes it. No second person, no review
//   queue, no self-approval switch. If it can't, it can't even start a draft of it.
// - Ladder: publisher < editor < approver < admin, each inherits the one below.
// - A token is the person. Same can() rules for the builder API and the agent API. No sandbox below her, no extra powers.
// - A page needs its address before it is published: one API rule. The builder sends the address box; an agent sends
//   the address the person confirmed (confirm_url). Missing or different: confirmation_required.
// Test-first: proposed names are publishPage/publishTemplate/publishSitePart/publishBrand (server/services/publish-now.ts)
// and the agent tool save_page_type.
import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { agentTokens, reviews } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import { callOperation } from '../server/services/agent/operations'
import { authenticateAgent, createAgentToken } from '../server/services/agent/tokens'
import { editBrand, getBrand } from '../server/services/brand'
import { applyPageOps, binPage, createPage, getPage, readDoc, requirePage, restoreFromBin } from '../server/services/pages'
import { unpublishPage } from '../server/services/publish'
import * as tokensModule from '../server/services/agent/tokens'
import { OPERATIONS } from '../server/services/agent/operations'
import { readSettings, siteSettingsSchema } from '../shared/settings'
import { publishBrand, publishPage, publishSitePart, publishTemplate } from '../server/services/publish-now'
import { editSitePart, getSitePart, requireSitePart } from '../server/services/site-parts'
import { createTemplateDraft, editTemplate, getTemplate, listTemplates, requireTemplate } from '../server/services/templates'
import { toolsFor, TASKS, type TaskType } from '../shared/ai-tasks'
import { can, type Role } from '../shared/roles'
import { richTextFromParagraphs } from '../shared/richtext'
import { PASSWORD_FOR_TESTS, code, drain, world, type World } from './agent-helpers'

const REASON = 'The person asked for this'
const text = (s: string) => ({ type: 'RichText', props: { content: richTextFromParagraphs([s]) } })
type Who = { id: string; role: Role; isOperator: boolean }

async function site() {
  const w = await world()
  const { user } = createUser(w.ctx, { email: 'kate@example.org', name: 'Kate', role: 'publisher', password: PASSWORD_FOR_TESTS })
  const people: Record<Role, Who> = { publisher: { id: user.id, role: 'publisher', isOperator: false }, editor: w.editor, approver: w.approver, admin: w.admin }
  return { ...w, people }
}
type Site = Awaited<ReturnType<typeof site>>

function tokenFor(w: Site, role: Role) {
  const made = createAgentToken(w.ctx, w.admin, { name: `${role} agent`, access: 'draft', ownerUserId: w.people[role].id })
  return authenticateAgent(w.ctx, made.secret, null)
}
const asAgent = (w: World, agent: ReturnType<typeof tokenFor>) => (name: string, input: Record<string, unknown>) => callOperation(w.ctx, agent, name, input) as any
const isLive = (w: World, pageId: string) => (callOperation(w.ctx, w.agent, 'get_page', { page_id: pageId }) as any).page.is_live as boolean
const pendingReviews = (w: World) => w.ctx.db.select().from(reviews).where(eq(reviews.state, 'pending')).all()
const ROLES_UP: Role[] = ['publisher', 'editor', 'approver', 'admin']

describe('the ladder: each role inherits the one below', () => {
  it.each([
    ['publisher', { page: true, template: false, part: false, brand: false }],
    ['editor', { page: true, template: true, part: false, brand: false }],
    ['approver', { page: true, template: true, part: true, brand: true }],
    ['admin', { page: true, template: true, part: true, brand: true }],
  ] as const)('%s', (role, want) => {
    const a = { role, isOperator: false }
    expect({ page: can(a, 'page.edit') && can(a, 'page.publish'), template: can(a, 'template.edit'), part: can(a, 'sitePart.edit'), brand: can(a, 'brand.edit') }).toEqual(want)
  })

  it('settings stay admin-only until "important site settings" is defined', () => {
    expect(can({ role: 'approver', isOperator: false }, 'settings.manage')).toBe(false)
    expect(can({ role: 'admin', isOperator: false }, 'settings.manage')).toBe(true)
  })
})

describe('pages: every role edits and publishes in the builder, no second person', () => {
  it.each(ROLES_UP)('%s publishes a page alone, with the address box filled', async (role) => {
    const w = await site()
    const me = w.people[role]
    const { page } = createPage(w.ctx, me, { title: 'Spring appeal', template: 'standard' })
    applyPageOps(w.ctx, me, page.id, 0, [{ op: 'add_block', block: text('Hello') }])
    publishPage(w.ctx, me, page.id, { address: '/spring-appeal' })
    await drain(w)
    expect(isLive(w, page.id)).toBe(true)
    expect(pendingReviews(w)).toEqual([])
  })

  it('the address is required and must be where the page goes live (one rule, same code as the agent)', async () => {
    const w = await site()
    const me = w.people.publisher
    const { page } = createPage(w.ctx, me, { title: 'Spring appeal', template: 'standard' })
    applyPageOps(w.ctx, me, page.id, 0, [{ op: 'add_block', block: text('Hello') }])
    expect(await code(() => publishPage(w.ctx, me, page.id, { address: '' }))).toBe('confirmation_required')
    expect(await code(() => publishPage(w.ctx, me, page.id, { address: '/somewhere-else' }))).toBe('confirmation_required')
    await drain(w)
    expect(isLive(w, page.id)).toBe(false)
  })
})

describe("templates: editor and up publish them; a publisher can't even draft one", () => {
  it('editor creates, edits and publishes a page type alone', async () => {
    const w = await site()
    const t = listTemplates(w.ctx)[0] as any
    const cur = getTemplate(w.ctx, t.id)
    editTemplate(w.ctx, w.editor, t.id, cur.revision, { ...cur.doc, label: 'Standard page (edited)' })
    publishTemplate(w.ctx, w.editor, t.id)
    await drain(w)
    const row = requireTemplate(w.ctx, t.id)
    expect(row.publishedVersionId).toBe(row.draftVersionId)
    expect(pendingReviews(w)).toEqual([])
    const made = createTemplateDraft(w.ctx, w.editor, { key: 'landing', rules: { ...cur.doc, label: 'Landing' } })
    publishTemplate(w.ctx, w.editor, made.id)
    await drain(w)
    expect(requireTemplate(w.ctx, made.id).publishedVersionId).not.toBeNull()
  })

  it('publisher cannot create, edit, submit or publish a page type', async () => {
    const w = await site()
    const kate = w.people.publisher
    const t = listTemplates(w.ctx)[0] as any
    const cur = getTemplate(w.ctx, t.id)
    expect(await code(() => createTemplateDraft(w.ctx, kate, { key: 'landing', rules: { ...cur.doc, label: 'Landing' } }))).toBe('forbidden')
    expect(await code(() => editTemplate(w.ctx, kate, t.id, cur.revision, cur.doc))).toBe('forbidden')
    expect(await code(() => publishTemplate(w.ctx, kate, t.id))).toBe('forbidden')
  })
})

describe('menu, header, footer and branding: approver and up', () => {
  it('approver edits and publishes the menu alone; editor cannot draft or submit it', async () => {
    const w = await site()
    const part = getSitePart(w.ctx, w.menuId)
    const doc = { ...(part.doc as any), items: [...(part.doc as any).items, { id: 'b_menu0003', label: 'Spring', target: { type: 'url', url: '/events' }, children: [] }] }
    expect(await code(() => editSitePart(w.ctx, w.editor, w.menuId, part.revision, doc))).toBe('forbidden')
    expect(await code(() => publishSitePart(w.ctx, w.editor, w.menuId))).toBe('forbidden')
    editSitePart(w.ctx, w.approver, w.menuId, part.revision, doc)
    publishSitePart(w.ctx, w.approver, w.menuId)
    await drain(w)
    const row = requireSitePart(w.ctx, w.menuId)
    expect(row.publishedVersionId).toBe(row.draftVersionId)
    expect(pendingReviews(w)).toEqual([])
  })

  it('approver edits and publishes branding alone; editor cannot', async () => {
    const w = await site()
    const b = getBrand(w.ctx)
    expect(await code(() => editBrand(w.ctx, w.editor, b.revision, b.doc))).toBe('forbidden')
    expect(await code(() => publishBrand(w.ctx, w.editor))).toBe('forbidden')
    editBrand(w.ctx, w.approver, b.revision, { ...(b.doc as any) })
    // An unchanged doc has nothing to publish; what matters is that the approver is allowed at all.
    expect(await code(() => publishBrand(w.ctx, w.approver))).not.toBe('forbidden')
  })
})

describe('a token is the person: same rules through the agent API', () => {
  it('publisher token: page goes live after the person confirms the address; no review queue', async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'publisher'))
    const r = call('create_page', { title: 'Spring appeal', page_type: 'standard', slug: 'spring-appeal', sections: [text('Hi')], reason: REASON })
    expect(await code(() => call('publish_change', { change_id: r.change.id }))).toBe('confirmation_required')
    call('publish_change', { change_id: r.change.id, confirm_url: '/spring-appeal' })
    await drain(w)
    expect(isLive(w, r.change.targets[0].id)).toBe(true)
    expect(pendingReviews(w)).toEqual([])
  })

  it('admin token is the same: no "sent to a person" fallback, it needs the confirmed address', async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'admin'))
    const r = call('create_page', { title: 'Spring appeal', page_type: 'standard', slug: 'spring-appeal', sections: [text('Hi')], reason: REASON })
    expect(await code(() => call('publish_change', { change_id: r.change.id }))).toBe('confirmation_required')
    expect(pendingReviews(w)).toEqual([])
  })

  it('there is no request_publish tool any more: nobody else approves', async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'admin'))
    expect(await code(() => call('request_publish', { change_id: 'chg_x' }))).toBe('not_found')
  })

  it('approver token publishes a menu change alone (no address to confirm for a menu)', async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'approver'))
    const r = call('add_menu_item', { label: 'Spring', url: '/events', reason: REASON })
    const p = call('publish_change', { change_id: r.change.id })
    expect(p.result.published).toBe(true)
    await drain(w)
    expect(JSON.stringify(call('get_site_part', { kind: 'menu' }))).toContain('Spring')
    expect(pendingReviews(w)).toEqual([])
  })

  it('editor token saves and publishes a page type (save_page_type); publisher token is refused', async () => {
    const w = await site()
    const cur = getTemplate(w.ctx, (listTemplates(w.ctx)[0] as any).id)
    const rules = { ...cur.doc, label: 'Landing' }
    expect(await code(() => asAgent(w, tokenFor(w, 'publisher'))('save_page_type', { key: 'landing', rules, reason: REASON }))).toBe('forbidden')
    const r = asAgent(w, tokenFor(w, 'editor'))('save_page_type', { key: 'landing', rules, reason: REASON })
    await drain(w)
    expect(requireTemplate(w.ctx, r.page_type.id).publishedVersionId).not.toBeNull()
  })

  it('get_site says templates are updatable for an editor token and not for a publisher token', async () => {
    const w = await site()
    expect(asAgent(w, tokenFor(w, 'editor'))('get_site', {}).you.can_update).toContain('templates')
    expect(asAgent(w, tokenFor(w, 'publisher'))('get_site', {}).you.cannot_update).toContain('templates')
  })
})

describe('the in-app assistant is the person too', () => {
  it('a publisher can use the assistant on pages; an editor on page types; nobody gets a submit-for-someone-else tool', () => {
    expect(toolsFor('publisher', 'page_edit')).toContain('update_props')
    expect(toolsFor('publisher', 'new_page')).toContain('create_draft')
    expect(toolsFor('publisher', 'template')).toEqual([])
    expect(toolsFor('editor', 'template')).toContain('set_template_rules')
    for (const t of Object.keys(TASKS) as TaskType[]) expect(TASKS[t].tools).not.toContain('submit_for_review')
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Spencer, 2 Dec 2026 02:51 BKK: "a page is not live until it has a url"; pull the rest of the approver workflow; CSS
// follows the edit right; a publisher can create, edit, delete; the agent has full control for its role.

const UUID = '0b6f1c3e-8a4d-4b7e-9c1f-2d3e4f5a6b7c'
const withSlug = (call: (n: string, i: Record<string, unknown>) => any, slug: string) =>
  call('create_page', { title: 'Spring appeal', page_type: 'standard', slug, sections: [text('Hi')], reason: REASON })

describe('a page is not live until it has a public URL (one rule, every publish path)', () => {
  it("the owner's token cannot put a page live when its only address is a GUID; it can once the page has a public URL", async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'publisher'))
    const r = withSlug(call, UUID)
    expect(await code(() => call('publish_change', { change_id: r.change.id }))).toBe('validation_failed')
    expect(await code(() => call('publish_change', { change_id: r.change.id, confirm_url: `/${UUID}` }))).toBe('validation_failed')
    await drain(w)
    expect(isLive(w, r.change.targets[0].id)).toBe(false)
    call('set_page_details', { page_id: r.change.targets[0].id, slug: 'spring-appeal', change_id: r.change.id, reason: REASON })
    // A public URL is set: the owner path still wants the person's confirmed address, then it goes live.
    expect(await code(() => call('publish_change', { change_id: r.change.id }))).toBe('confirmation_required')
    expect(call('publish_change', { change_id: r.change.id, confirm_url: '/spring-appeal' }).result.published).toBe(true)
    await drain(w)
    expect(isLive(w, r.change.targets[0].id)).toBe(true)
  })

  it('an admin token cannot either: there is no rule or switch that skips the public URL', async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'admin'))
    const r = withSlug(call, UUID)
    expect(await code(() => call('publish_change', { change_id: r.change.id, confirm_url: `/${UUID}` }))).toBe('validation_failed')
    await drain(w)
    expect(isLive(w, r.change.targets[0].id)).toBe(false)
  })

  it('the builder refuses a GUID-only or /_test/ address even when the box matches it', async () => {
    const w = await site()
    const me = w.people.publisher
    const { page } = createPage(w.ctx, me, { title: 'Spring appeal', template: 'standard', slug: UUID })
    applyPageOps(w.ctx, me, page.id, 0, [{ op: 'add_block', block: text('Hello') }])
    expect(await code(() => publishPage(w.ctx, me, page.id, { address: `/${UUID}` }))).toBe('validation_failed')
    await drain(w)
    expect(isLive(w, page.id)).toBe(false)
  })

  it('confirming a /_test/ address (the reserved prefix) is not confirming a public URL', async () => {
    const w = await site()
    w.ctx.db.update((await import('../server/db/schema')).sites).set({ primaryDomain: 'flyingsquirrels.skewstone.com' }).run()
    const call = asAgent(w, tokenFor(w, 'publisher'))
    const r = withSlug(call, 'new-page-url')
    expect(r.change).not.toHaveProperty('test_url')
    const reserved = 'https://flyingsquirrels.skewstone.com/_test/0b9d1b9e-6c1f-4d7e-9c55-0d3a1c2b4e5f/'
    expect(await code(() => call('publish_change', { change_id: r.change.id, confirm_url: reserved }))).toBe('confirmation_required')
    expect(isLive(w, r.change.targets[0].id)).toBe(false)
  })
})

describe('no approval workflow is left', () => {
  it('no Approvals screen, no review routes, no self-approval setting, no approve/review tools', () => {
    for (const f of ['app/pages/approvals', 'app/components/approvals', 'app/pages/settings/workflow.vue', 'server/api/v1/reviews/[id]/approve.post.ts', 'server/api/v1/reviews/[id]/send-back.post.ts', 'server/api/v1/agent/changes/[id]/approve.post.ts']) expect(existsSync(f), f).toBe(false)
    expect('workflow' in siteSettingsSchema.shape).toBe(false)
    expect('workflow' in readSettings({ workflow: { selfApproval: true } })).toBe(false)
    expect(OPERATIONS.map((o) => o.name).filter((n) => /approve|(^|_)review/.test(n))).toEqual([])
  })

  it('publishing never leaves anything pending on another person', async () => {
    const w = await site()
    const me = w.people.publisher
    const { page } = createPage(w.ctx, me, { title: 'Spring appeal', template: 'standard' })
    applyPageOps(w.ctx, me, page.id, 0, [{ op: 'add_block', block: text('Hello') }])
    publishPage(w.ctx, me, page.id, { address: '/spring-appeal' })
    expect(w.ctx.db.select().from(reviews).all().filter((r) => r.state === 'pending')).toEqual([])
  })
})

describe('CSS follows the edit right of the thing it sits on', () => {
  const SHEET = 'a { text-underline-offset: 0.15em; }'
  it('a publisher sets section CSS on a page and publishes it with the page (builder and token)', async () => {
    const w = await site()
    const kate = w.people.publisher
    const { page } = createPage(w.ctx, kate, { title: 'Spring appeal', template: 'standard' })
    const added = applyPageOps(w.ctx, kate, page.id, 0, [{ op: 'add_block', block: text('Hello') }])
    const blockId = added.doc.blocks.at(-1)!.id
    applyPageOps(w.ctx, kate, page.id, added.revision, [{ op: 'set_block_css', blockId, css: SHEET }])
    publishPage(w.ctx, kate, page.id, { address: '/spring-appeal' })
    await drain(w)
    expect(readDoc(w.ctx, requirePage(w.ctx, page.id).publishedVersionId!).blocks.find((b) => b.id === blockId)!.css).toBe(SHEET)

    const call = asAgent(w, tokenFor(w, 'publisher'))
    const r = call('set_block_css', { path: '/events', block_id: getPage(w.ctx, w.pageId).doc.blocks[0]!.id, css: SHEET, reason: REASON })
    expect(r.if_you_publish.outcome).toBe('goes_live_after_confirm')
    expect(call('publish_change', { change_id: r.change.id, confirm_url: '/events' }).result.published).toBe(true)
    await drain(w)
    expect(pendingReviews(w)).toEqual([])
  })

  it('an approver sets brand CSS and publishes it; a publisher or editor cannot touch brand CSS', async () => {
    const w = await site()
    const b = getBrand(w.ctx)
    expect(await code(() => editBrand(w.ctx, w.people.publisher, b.revision, { ...(b.doc as any), customCss: SHEET }))).toBe('forbidden')
    expect(await code(() => editBrand(w.ctx, w.editor, b.revision, { ...(b.doc as any), customCss: SHEET }))).toBe('forbidden')
    editBrand(w.ctx, w.approver, b.revision, { ...(b.doc as any), customCss: SHEET })
    publishBrand(w.ctx, w.approver)
    await drain(w)
    const after = getBrand(w.ctx)
    expect(after.pack.publishedVersionId).toBe(after.pack.draftVersionId)
  })

})

describe('a publisher has full domain over pages: create, edit, unpublish, delete, restore', () => {
  async function livePage(w: Site, who: Who, title = 'Spring appeal') {
    const { page } = createPage(w.ctx, who, { title, template: 'standard' })
    applyPageOps(w.ctx, who, page.id, 0, [{ op: 'add_block', block: text('Hello') }])
    publishPage(w.ctx, who, page.id, { address: requirePage(w.ctx, page.id).path })
    await drain(w)
    return page.id
  }

  it('in the builder: unpublishes, bins anyone’s page, and restores from the bin', async () => {
    const w = await site()
    const kate = w.people.publisher
    const id = await livePage(w, kate)
    expect(await code(() => binPage(w.ctx, kate, id))).toBe('invalid_state') // live: take it offline first
    unpublishPage(w.ctx, kate, id)
    await drain(w)
    expect(isLive(w, id)).toBe(false)
    binPage(w.ctx, kate, id)
    restoreFromBin(w.ctx, kate, id)
    const theirs = createPage(w.ctx, w.editor, { title: 'Someone else', template: 'standard' }).page.id
    binPage(w.ctx, kate, theirs)
    expect(await code(() => getPage(w.ctx, theirs))).toBe('not_found')
  })

  it('through her token: unpublish_page and delete_page, same can() as the builder', async () => {
    const w = await site()
    const kate = w.people.publisher
    const id = await livePage(w, kate)
    const call = asAgent(w, tokenFor(w, 'publisher'))
    expect(call('get_site', {}).you.can_update).toEqual(expect.arrayContaining(['pages', 'page_css', 'delete_pages']))
    expect(await code(() => call('delete_page', { page_id: id, reason: REASON }))).toBe('invalid_state')
    call('unpublish_page', { page_id: id, reason: REASON })
    await drain(w)
    expect(isLive(w, id)).toBe(false)
    call('delete_page', { page_id: id, reason: REASON })
    expect(await code(() => getPage(w.ctx, id))).toBe('not_found')
    const ro = createAgentToken(w.ctx, w.admin, { name: 'reader', access: 'read', ownerUserId: kate.id })
    const reader = asAgent(w, authenticateAgent(w.ctx, ro.secret, null))
    expect(await code(() => reader('unpublish_page', { page_id: w.pageId, reason: REASON }))).toBe('forbidden')
  })
})

describe('the agent has full control for its role: branding and settings', () => {
  it('approver and admin tokens edit and publish branding; publisher and editor tokens are refused', async () => {
    const w = await site()
    for (const role of ['publisher', 'editor'] as const) {
      const call = asAgent(w, tokenFor(w, role))
      expect(await code(() => call('set_brand', { changes: { menuStyle: 'hamburger' }, reason: REASON })), role).toBe('forbidden')
      expect(call('get_site', {}).you.cannot_update).toContain('branding')
    }
    for (const role of ['approver', 'admin'] as const) {
      const call = asAgent(w, tokenFor(w, role))
      expect(call('get_site', {}).you.can_update).toContain('branding')
      const style = role === 'approver' ? 'hamburger' : 'centred'
      const r = call('set_brand', { changes: { menuStyle: style, customCss: 'a { color: inherit; }' }, reason: REASON })
      expect(r.result.published).toBe(true)
      await drain(w)
      expect(call('get_brand', {}).brand.menuStyle).toBe(style)
    }
  })

  it('an admin token reads and changes the same non-secret settings the builder does; others cannot', async () => {
    const w = await site()
    expect(await code(() => asAgent(w, tokenFor(w, 'approver'))('update_settings', { changes: { titlePattern: '{page} - {site}' }, reason: REASON }))).toBe('forbidden')
    const call = asAgent(w, tokenFor(w, 'admin'))
    expect(call('get_site', {}).you.can_update).toContain('settings')
    call('update_settings', { changes: { titlePattern: '{page} - {site}' }, reason: REASON })
    expect(call('get_settings', {}).settings.titlePattern).toBe('{page} - {site}')
    expect(await code(() => call('update_settings', { changes: { agents: { paused: true } }, reason: REASON }))).toBe('validation_failed')
    expect(await code(() => call('update_settings', { changes: { workflow: { selfApproval: true } }, reason: REASON }))).toBe('validation_failed')
  })
})

// Spencer, 2 Dec 2026 03:04 BKK, told what always-allow is: "i think that we can probably bin it."
describe('always-allow is gone', () => {
  it('no switch on the token, no admin route, no script command, no screen, no get_site field', async () => {
    expect(Object.keys(tokensModule).filter((k) => /alwaysAllow/i.test(k))).toEqual([])
    expect(Object.keys(agentTokens).filter((k) => /alwaysAllow/i.test(k))).toEqual([])
    for (const f of ['server/api/v1/agent/tokens/[id]/always-allow.post.ts', 'server/api/v1/agent/tokens/[id]/always-allow.delete.ts', 'app/components/settings/agents/AlwaysAllowDialog.vue']) expect(existsSync(f), f).toBe(false)
    expect((await import('node:fs')).readFileSync('scripts/agent-token.ts', 'utf8')).not.toMatch(/always-allow/)
    const w = await site()
    const cols = (w.ctx.db as any).$client.prepare('PRAGMA table_info(agent_tokens)').all().map((c: { name: string }) => c.name)
    expect(cols.filter((c: string) => c.startsWith('always_allow'))).toEqual([])
    const view = asAgent(w, tokenFor(w, 'publisher'))('get_site', {})
    expect(JSON.stringify(view)).not.toMatch(/always.?allow/i)
  })

  it('nothing publishes by a switch: the rules module has no decision function left', async () => {
    const rulesModule = await import('../shared/agent/rules')
    expect(Object.keys(rulesModule).filter((k) => /decide|alwaysAllow|ALWAYS_ALLOW/.test(k))).toEqual([])
  })

})

// Spencer, 2 Dec 2026 03:06 BKK: "token publish rules should be the same as owner rules". A token has no permission layer
// of its own: what it may edit and publish is its owner's role (the same can() as the builder) plus the public-URL rule.
describe('a token has no rules of its own, only its owner\'s role', () => {
  it('no rules on the token, no presets, no rule_denied, no rules in get_site', async () => {
    expect(Object.keys(agentTokens).filter((k) => /rules/i.test(k))).toEqual([])
    expect(existsSync('shared/agent/presets.ts')).toBe(false)
    const rulesModule = await import('../shared/agent/rules')
    expect(Object.keys(rulesModule).filter((k) => /rule|preset|stagingDenial|limitProblems|globMatches/i.test(k))).toEqual([])
    expect((await import('node:fs')).readFileSync('server/services/errors.ts', 'utf8')).not.toMatch(/rule_denied/)
    const w = await site()
    const cols = (w.ctx.db as any).$client.prepare('PRAGMA table_info(agent_tokens)').all().map((c: { name: string }) => c.name)
    expect(cols).not.toContain('rules')
    const view = asAgent(w, tokenFor(w, 'admin'))('get_site', {})
    expect(view.you.rules).toBeUndefined()
    expect(view.rules).toBeUndefined()
    expect(view.rule_presets).toBeUndefined()
  })

  it('a publisher token cannot publish a page type, a menu or the brand (forbidden, as in the builder)', async () => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, 'publisher'))
    const cur = getTemplate(w.ctx, (listTemplates(w.ctx)[0] as any).id)
    expect(await code(() => call('save_page_type', { key: 'landing', rules: { ...cur.doc, label: 'Landing' }, reason: REASON }))).toBe('forbidden')
    expect(await code(() => call('add_menu_item', { label: 'Spring', url: '/events', reason: REASON }))).toBe('forbidden')
    expect(await code(() => call('set_brand', { changes: { menuStyle: 'hamburger' }, reason: REASON }))).toBe('forbidden')
  })

  it.each(['approver', 'admin'] as const)('an %s token publishes a page type, a menu and the brand with no rule involved', async (role) => {
    const w = await site()
    const call = asAgent(w, tokenFor(w, role))
    const cur = getTemplate(w.ctx, (listTemplates(w.ctx)[0] as any).id)
    const pt = call('save_page_type', { key: 'landing', rules: { ...cur.doc, label: 'Landing' }, reason: REASON })
    const m = call('add_menu_item', { label: 'Spring', url: '/events', reason: REASON })
    expect(call('publish_change', { change_id: m.change.id }).result.published).toBe(true)
    expect(call('set_brand', { changes: { menuStyle: 'hamburger' }, reason: REASON }).result.published).toBe(true)
    await drain(w)
    expect(requireTemplate(w.ctx, pt.page_type.id).publishedVersionId).not.toBeNull()
    expect(JSON.stringify(call('get_site_part', { kind: 'menu' }))).toContain('Spring')
    expect(call('get_brand', {}).brand.menuStyle).toBe('hamburger')
  })
})

