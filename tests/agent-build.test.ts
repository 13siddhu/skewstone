// Phase 5: build several pages (and menu entries) in one change.
import { describe, expect, it } from 'vitest'
import { callOperation } from '../server/services/agent/operations'
import { richTextFromParagraphs } from '../shared/richtext'
import { enableAlwaysAllow, authenticateAgent } from '../server/services/agent/tokens'
import { PASSWORD_FOR_TESTS, PUBLISH_ALL, code, drain, world, type World } from './agent-helpers'

const REASON = 'Owner asked for an About area'
const call = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any
const text = (s: string) => ({ type: 'RichText', props: { content: richTextFromParagraphs([s]) } })
const ABOUT = [
  { ref: 'about', title: 'About us', page_type: 'standard', menu: { label: 'About' }, sections: [text('Who we are.')] },
  { title: 'Our team', page_type: 'standard', parent_ref: 'about', menu: { label: 'Our team', under_label: 'About' } },
]

describe('create_pages', () => {
  it('creates nested pages and menu entries as one draft change that goes live once the person confirms every address', async () => {
    const w = await world(PUBLISH_ALL)
    const r = call(w, 'create_pages', { pages: ABOUT, reason: REASON })
    expect(r.result.pages_created.map((p: any) => p.path)).toEqual(['/about-us', '/about-us/our-team'])
    expect(r.result.menus_edited).toEqual(['main'])
    // Was "goes_to_review" (a person approved). Now the token is the person: it publishes after the addresses are confirmed.
    expect(r.if_you_publish.outcome).toBe('goes_live_after_confirm')
    expect(r.if_you_publish.confirm_url).toEqual(['/about-us', '/about-us/our-team'])
    const menu = call(w, 'get_site_part', { kind: 'menu' })
    const json = JSON.stringify(menu)
    expect(json).toContain('About')
    expect(json).toContain('Our team')
    expect(call(w, 'get_page', { path: '/about-us' }).page).toMatchObject({ is_live: false })
  })

  it('is all or nothing: a bad page later in the list creates nothing', async () => {
    const w = await world(PUBLISH_ALL)
    const pages = [...ABOUT, { title: 'Give', page_type: 'standard', sections: [{ type: 'DonationEmbed', props: {} }] }]
    expect(await code(() => call(w, 'create_pages', { pages, reason: REASON }))).toBe('never_list')
    expect(await code(() => call(w, 'get_page', { path: '/about-us' }))).toBe('not_found')
    const missingParent = [{ title: 'Child', page_type: 'standard', parent_ref: 'nope' }]
    expect(await code(() => call(w, 'create_pages', { pages: missingParent, reason: REASON }))).toBe('validation_failed')
    const badMenu = [{ title: 'Lost', page_type: 'standard', menu: { under_label: 'Nowhere' } }]
    expect(await code(() => call(w, 'create_pages', { pages: badMenu, reason: REASON }))).toBe('not_found')
    expect(await code(() => call(w, 'get_page', { path: '/lost' }))).toBe('not_found')
  })

  it('always-allow does not cover building several pages, but a rule with maxNewPages does', async () => {
    const big = [{ label: 'Build', actions: ['create_page', 'edit_menu', 'edit_text', 'edit_sections', 'edit_page_details', 'add_link'], result: 'publish', limits: { maxNewPages: 3, allowNewLinks: true } }]
    const w = await world(big)
    const r = call(w, 'create_pages', { pages: ABOUT, reason: REASON })
    expect(r.if_you_publish.outcome).toBe('goes_live')
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(call(w, 'get_page', { path: '/about-us/our-team' }).page.is_live).toBe(true)

    const tight = await world([{ ...big[0], limits: { maxNewPages: 1, allowNewLinks: true } }])
    // Rules alone no longer publish it; the token publishes as its person once the addresses are confirmed (was goes_to_review).
    expect(call(tight, 'create_pages', { pages: ABOUT, reason: REASON }).if_you_publish.outcome).toBe('goes_live_after_confirm')

    const aa = await world([])
    enableAlwaysAllow(aa.ctx, aa.admin, aa.tokenId, { permanent: true, siteName: 'Test charity', password: PASSWORD_FOR_TESTS })
    const signedIn = { ...aa, agent: authenticateAgent(aa.ctx, aa.secret, null) }
    const multi = call(signedIn, 'create_pages', { pages: ABOUT, reason: REASON })
    expect(multi.if_you_publish.outcome).toBe('goes_live_after_confirm') // was goes_to_review
    expect(multi.if_you_publish.reasons.join(' ')).toMatch(/Always-allow does not/)
    expect(call(signedIn, 'create_pages', { pages: [{ title: 'Solo', page_type: 'standard' }], reason: REASON }).if_you_publish.outcome).toBe('goes_live')
  })
})

describe('create_pages errors', () => {
  it('says which page and section is wrong, in input terms', async () => {
    const w = await world(PUBLISH_ALL)
    const e: any = await (async () => {
      try {
        call(w, 'create_pages', { pages: [{ title: 'Fine', page_type: 'standard' }, { title: 'Broken', page_type: 'standard', sections: [text('ok'), { type: 'Hero', props: { heading: 'No photo' } }] }], reason: REASON })
      } catch (x) {
        return x
      }
    })()
    expect(e.code).toBe('validation_failed')
    expect(e.message).toMatch(/^Page 2 \("Broken"\) \(pages\.1\.sections\.1\.props\.image\)/)
    expect(e.fields[0].path).toBe('pages.1.sections.1.props.image')
    expect(await code(() => call(w, 'get_page', { path: '/fine' }))).toBe('not_found')
  })
})

describe('page types as an agent sees them', () => {
  it('leaves never-list sections out of allowed types and flags page types an agent cannot make', async () => {
    const w = await world()
    const types = call(w, 'list_page_types', {}).page_types
    for (const t of types) expect(t.allowed_section_types, t.key).not.toContain('DonationEmbed')
    expect(types.find((t: any) => t.key === 'campaign')).toMatchObject({ agent_can_create: false })
    expect(types.find((t: any) => t.key === 'standard')).toMatchObject({ agent_can_create: true })
    expect(call(w, 'get_page', { path: '/events' }).page.allowed_section_types ?? []).not.toContain('Embed')
  })
})

describe('undoing a build', () => {
  const BUILD = ['create_page', 'edit_menu', 'edit_sections', 'edit_page_details', 'add_link']
  const big = (undo: boolean) => [{ label: 'Build', actions: undo ? [...BUILD, 'undo_change'] : BUILD, result: 'publish', limits: { maxNewPages: 3, allowNewLinks: true } }]
  async function built(undo: boolean) {
    const w = await world(big(undo))
    const r = call(w, 'create_pages', { pages: ABOUT, reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(true)
    return { w, changeId: r.change.id as string }
  }

  it('an agent undoes its own build: the menu goes back and its new pages go offline', async () => {
    const { w, changeId } = await built(true)
    const u = call(w, 'undo_change', { change_id: changeId, reason: 'Owner changed their mind' })
    expect(u.result.pages_taken_offline).toEqual(['About us', 'Our team'])
    await drain(w)
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(false)
    expect(call(w, 'get_page', { path: '/about-us/our-team' }).page.is_live).toBe(false)
    expect(JSON.stringify(call(w, 'get_site_part', { kind: 'menu' }))).not.toContain('Our team')
    expect(call(w, 'get_change', { change_id: changeId }).change.status).toBe('undone')
  })

  it('without a rule that lets undo_change go live, the agent is refused and nothing changes; an admin can undo it', async () => {
    const { adminUndoChange, listAllChanges } = await import('../server/services/agent/admin')
    const { w, changeId } = await built(false)
    const before = listAllChanges(w.ctx, w.admin, { limit: 50 }).length
    const refused: any = await (async () => { try { call(w, 'undo_change', { change_id: changeId, reason: REASON }) } catch (e) { return e } })()
    expect(refused.code).toBe('invalid_state')
    expect(refused.message).toMatch(/admin can undo the whole change/)
    expect(listAllChanges(w.ctx, w.admin, { limit: 50 })).toHaveLength(before)
    expect(JSON.stringify(call(w, 'get_site_part', { kind: 'menu' }))).toContain('Our team')
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(true)

    const u = adminUndoChange(w.ctx, w.admin, changeId, 'Not wanted after all')
    expect(u.pagesTakenOffline).toEqual(['About us', 'Our team'])
    await drain(w)
    expect(listAllChanges(w.ctx, w.admin, { limit: 10 }).find((c) => c.id === changeId)!.status).toBe('undone')
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(false)
    expect(call(w, 'get_page', { path: '/about-us/our-team' }).page.is_live).toBe(false)
    expect(JSON.stringify(call(w, 'get_site_part', { kind: 'menu' }))).not.toContain('Our team')
  })

  it('an agent cannot take offline a page a person has published since, or a page another token made', async () => {
    const { w, changeId } = await built(true)
    const { addToken } = await import('./agent-helpers')
    const other = addToken(w, { name: 'Other bot', access: 'draft', rules: big(true) })
    expect(await code(() => callOperation(w.ctx, other.agent, 'undo_change', { change_id: changeId, reason: REASON }))).toBe('not_found')

    const { applyPageOps } = await import('../server/services/pages')
    const { approveReview, submitPage } = await import('../server/services/reviews')
    const page = call(w, 'get_page', { path: '/about-us' }).page
    applyPageOps(w.ctx, w.editor, page.page_id, (await import('../server/services/pages')).getPage(w.ctx, page.page_id).revision, [{ op: 'set_seo', description: 'Edited by a person' }])
    const sub = submitPage(w.ctx, w.editor, page.page_id)
    approveReview(w.ctx, w.approver, sub.reviewId, { versionId: sub.versionId })
    await drain(w)
    expect(await code(() => call(w, 'undo_change', { change_id: changeId, reason: REASON }))).toBe('conflict')
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(true)
  })

  it('an agent undo of a change that only created a page takes it offline without an undo change', async () => {
    const w = await world([{ label: 'Pages', actions: ['create_page', 'edit_sections', 'edit_page_details', 'undo_change'], result: 'publish' }])
    const r = call(w, 'create_pages', { pages: [{ title: 'Solo', page_type: 'standard' }], reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    const u = call(w, 'undo_change', { change_id: r.change.id, reason: 'Owner changed their mind' })
    expect(u.result).toMatchObject({ undone: true, pages_taken_offline: ['Solo'] })
    await drain(w)
    expect(call(w, 'get_page', { path: '/solo' }).page.is_live).toBe(false)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('undone')
  })

  it('an admin undo of a change that only created pages needs no undo change', async () => {
    const { adminUndoChange } = await import('../server/services/agent/admin')
    const w = await world([{ label: 'Pages', actions: ['create_page', 'edit_sections', 'edit_page_details'], result: 'publish' }])
    const r = call(w, 'create_pages', { pages: [{ title: 'Solo', page_type: 'standard' }], reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    const u = adminUndoChange(w.ctx, w.admin, r.change.id, 'Not wanted after all')
    expect(u.undoChangeId).toBeNull()
    await drain(w)
    expect(call(w, 'get_page', { path: '/solo' }).page.is_live).toBe(false)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('undone')
  })
})

// Since 2 Dec 2026 ("can or can't") people never wait for each other. The only agent changes that still wait for a
// person are custom CSS ones (CSS left for now). These tests used to send a two-page build to an approver; they now
// send CSS changes, which an admin (design.css) approves in one step.
describe('approve whole change (custom CSS is the only thing still waiting for a person)', () => {
  const SHEET = 'a { text-underline-offset: 0.15em; }'
  const heroOf = (w: World, path: string) => call(w, 'get_page', { path }).sections.find((x: any) => x.type === 'Hero').block_id
  function cssChange(w: World) {
    const r = call(w, 'set_block_css', { path: '/events', block_id: heroOf(w, '/events'), css: SHEET, reason: REASON })
    call(w, 'create_page', { title: 'Winter', page_type: 'standard', sections: [{ type: 'Hero', props: { heading: 'Winter', image: { media: 'med_00000000000000000000000001', alt: 'A dog' } } }], change_id: r.change.id, reason: REASON })
    call(w, 'set_block_css', { path: '/winter', block_id: heroOf(w, '/winter'), css: SHEET, change_id: r.change.id, reason: REASON })
    return r
  }

  async function secondAdmin(w: World) {
    const { createUser } = await import('../server/services/auth')
    const u = createUser(w.ctx, { email: 'other-admin@example.org', name: 'Other', role: 'admin', password: 'a-long-test-password' }).user
    return { id: u.id, role: 'admin' as const, isOperator: false }
  }

  it('another admin approves every page of a CSS change in one step; editors and approvers cannot', async () => {
    const { approveWholeChange, changeForReview } = await import('../server/services/agent/admin')
    const w = await world()
    const otherAdmin = await secondAdmin(w)
    const r = cssChange(w)
    const sent = call(w, 'publish_change', { change_id: r.change.id })
    expect(sent.change.status).toBe('review')
    const { reviews } = await import('../server/db/schema')
    const firstReview = w.ctx.db.select().from(reviews).all().find((x) => x.state === 'pending')!.id
    expect(changeForReview(w.ctx, w.approver, firstReview).change).toMatchObject({ id: r.change.id, pending: 2, total: 2 })
    expect(changeForReview(w.ctx, w.editor, firstReview).change).toBeNull()
    expect(await code(() => approveWholeChange(w.ctx, w.editor, r.change.id))).toBe('forbidden')
    expect(await code(() => approveWholeChange(w.ctx, w.approver, r.change.id))).toBe('forbidden')
    const done = approveWholeChange(w.ctx, otherAdmin, r.change.id)
    expect(done.approved).toHaveLength(2)
    await drain(w)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('published')
    expect(call(w, 'get_page', { path: '/winter' }).page.is_live).toBe(true)
    expect(await code(() => approveWholeChange(w.ctx, otherAdmin, r.change.id))).toBe('invalid_state')
  })

  it('is all or nothing: one item that cannot be approved approves none', async () => {
    const { approveWholeChange } = await import('../server/services/agent/admin')
    const w = await world()
    const r = cssChange(w)
    call(w, 'publish_change', { change_id: r.change.id })
    const { reviews } = await import('../server/db/schema')
    const { eq } = await import('drizzle-orm')
    // A second admin submitted one of them and self-approval is off.
    const one = w.ctx.db.select().from(reviews).where(eq(reviews.state, 'pending')).all()[0]!
    const otherAdmin = await secondAdmin(w)
    w.ctx.db.update(reviews).set({ submittedBy: otherAdmin.id }).where(eq(reviews.id, one.id)).run()
    expect(await code(() => approveWholeChange(w.ctx, otherAdmin, r.change.id))).toBe('forbidden')
    expect(w.ctx.db.select().from(reviews).where(eq(reviews.state, 'pending')).all()).toHaveLength(2)
  })
})
