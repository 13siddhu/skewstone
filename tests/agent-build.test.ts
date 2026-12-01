// Phase 5: build several pages (and menu entries) in one change.
import { describe, expect, it } from 'vitest'
import { callOperation } from '../server/services/agent/operations'
import { richTextFromParagraphs } from '../shared/richtext'
import { code, drain, world, type World } from './agent-helpers'
import { publishPageNow } from '../server/services/publish-now'

const REASON = 'Owner asked for an About area'
const call = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any
const text = (s: string) => ({ type: 'RichText', props: { content: richTextFromParagraphs([s]) } })
const ABOUT = [
  { ref: 'about', title: 'About us', page_type: 'standard', menu: { label: 'About' }, sections: [text('Who we are.')] },
  { title: 'Our team', page_type: 'standard', parent_ref: 'about', menu: { label: 'Our team', under_label: 'About' } },
]

describe('create_pages', () => {
  it('creates nested pages and menu entries as one draft change that goes live once the person confirms every address', async () => {
    const w = await world()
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
    const w = await world()
    const pages = [...ABOUT, { title: 'Give', page_type: 'standard', sections: [{ type: 'DonationEmbed', props: {} }] }]
    expect(await code(() => call(w, 'create_pages', { pages, reason: REASON }))).toBe('never_list')
    expect(await code(() => call(w, 'get_page', { path: '/about-us' }))).toBe('not_found')
    const missingParent = [{ title: 'Child', page_type: 'standard', parent_ref: 'nope' }]
    expect(await code(() => call(w, 'create_pages', { pages: missingParent, reason: REASON }))).toBe('validation_failed')
    const badMenu = [{ title: 'Lost', page_type: 'standard', menu: { under_label: 'Nowhere' } }]
    expect(await code(() => call(w, 'create_pages', { pages: badMenu, reason: REASON }))).toBe('not_found')
    expect(await code(() => call(w, 'get_page', { path: '/lost' }))).toBe('not_found')
  })

  // Was "always-allow does not cover building several pages, but a rule with maxNewPages does". A token has no rules
  // or always-allow now: the whole build goes live as the person, once every new address is confirmed.
  it('publishes the whole build as the person once every address is confirmed', async () => {
    const w = await world()
    const r = call(w, 'create_pages', { pages: ABOUT, reason: REASON })
    expect(await code(() => call(w, 'publish_change', { change_id: r.change.id, confirm_url: '/about-us' }))).toBe('confirmation_required')
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(false)
    call(w, 'publish_change', { change_id: r.change.id, confirm_url: ['/about-us', '/about-us/our-team'] })
    await drain(w)
    expect(call(w, 'get_page', { path: '/about-us/our-team' }).page.is_live).toBe(true)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('published')
  })
})

describe('create_pages errors', () => {
  it('says which page and section is wrong, in input terms', async () => {
    const w = await world()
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
  async function built() {
    const w = await world()
    const r = call(w, 'create_pages', { pages: ABOUT, reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id, confirm_url: ['/about-us', '/about-us/our-team'] })
    await drain(w)
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(true)
    return { w, changeId: r.change.id as string }
  }

  it('an agent undoes its own build: the menu goes back and its new pages go offline', async () => {
    const { w, changeId } = await built()
    const u = call(w, 'undo_change', { change_id: changeId, reason: 'Owner changed their mind' })
    expect(u.result.pages_taken_offline).toEqual(['About us', 'Our team'])
    await drain(w)
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(false)
    expect(call(w, 'get_page', { path: '/about-us/our-team' }).page.is_live).toBe(false)
    expect(JSON.stringify(call(w, 'get_site_part', { kind: 'menu' }))).not.toContain('Our team')
    expect(call(w, 'get_change', { change_id: changeId }).change.status).toBe('undone')
  })

  it('an admin can undo a build from the builder: the menu goes back and its pages go offline', async () => {
    const { adminUndoChange, listAllChanges } = await import('../server/services/agent/admin')
    const { w, changeId } = await built()
    const u = adminUndoChange(w.ctx, w.admin, changeId, 'Not wanted after all')
    expect(u.pagesTakenOffline).toEqual(['About us', 'Our team'])
    await drain(w)
    expect(listAllChanges(w.ctx, w.admin, { limit: 10 }).find((c) => c.id === changeId)!.status).toBe('undone')
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(false)
    expect(call(w, 'get_page', { path: '/about-us/our-team' }).page.is_live).toBe(false)
    expect(JSON.stringify(call(w, 'get_site_part', { kind: 'menu' }))).not.toContain('Our team')
  })

  it('an agent cannot take offline a page a person has published since, or a page another token made', async () => {
    const { w, changeId } = await built()
    const { addToken } = await import('./agent-helpers')
    const other = addToken(w, { name: 'Other bot', access: 'draft' })
    expect(await code(() => callOperation(w.ctx, other.agent, 'undo_change', { change_id: changeId, reason: REASON }))).toBe('not_found')

    const { applyPageOps } = await import('../server/services/pages')
    const page = call(w, 'get_page', { path: '/about-us' }).page
    applyPageOps(w.ctx, w.editor, page.page_id, (await import('../server/services/pages')).getPage(w.ctx, page.page_id).revision, [{ op: 'set_seo', description: 'Edited by a person' }])
    publishPageNow(w.ctx, w.admin, page.page_id)
    await drain(w)
    expect(await code(() => call(w, 'undo_change', { change_id: changeId, reason: REASON }))).toBe('conflict')
    expect(call(w, 'get_page', { path: '/about-us' }).page.is_live).toBe(true)
  })

  it('an agent undo of a change that only created a page takes it offline without an undo change', async () => {
    const w = await world()
    const r = call(w, 'create_pages', { pages: [{ title: 'Solo', page_type: 'standard' }], reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id, confirm_url: '/solo' })
    await drain(w)
    const u = call(w, 'undo_change', { change_id: r.change.id, reason: 'Owner changed their mind' })
    expect(u.result).toMatchObject({ undone: true, pages_taken_offline: ['Solo'] })
    await drain(w)
    expect(call(w, 'get_page', { path: '/solo' }).page.is_live).toBe(false)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('undone')
  })

  it('an admin undo of a change that only created pages needs no undo change', async () => {
    const { adminUndoChange } = await import('../server/services/agent/admin')
    const w = await world()
    const r = call(w, 'create_pages', { pages: [{ title: 'Solo', page_type: 'standard' }], reason: REASON })
    call(w, 'publish_change', { change_id: r.change.id, confirm_url: '/solo' })
    await drain(w)
    const u = adminUndoChange(w.ctx, w.admin, r.change.id, 'Not wanted after all')
    expect(u.undoChangeId).toBeNull()
    await drain(w)
    expect(call(w, 'get_page', { path: '/solo' }).page.is_live).toBe(false)
    expect(call(w, 'get_change', { change_id: r.change.id }).change.status).toBe('undone')
  })
})
