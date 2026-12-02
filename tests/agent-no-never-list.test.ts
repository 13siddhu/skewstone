// The agent never-list is gone (Spencer, 2 Dec 2026, 08:18 BKK: "bin it"). A token is its owner: if the owner could do
// it in the builder, the token can. Role gates that apply to everyone (embed.manage = editor) still apply.
import { describe, expect, it } from 'vitest'
import { callOperation, ERROR_CATALOG } from '../server/services/agent/operations'
import { createEmbed } from '../server/services/site'
import * as rules from '../shared/agent/rules'
import { readFileSync } from 'node:fs'
import { readDoc, requirePage } from '../server/services/pages'
import { addToken, code, world, type World } from './agent-helpers'
import { EMB } from './helpers'

const call = (w: World, name: string, input: Record<string, unknown>, agent = w.agent) => callOperation(w.ctx, agent, name, input) as any
const REASON = 'Testing that the owner decides'
const draft = (w: World) => readDoc(w.ctx, requirePage(w.ctx, w.pageId).draftVersionId!)

describe('no agent-only never-list', () => {
  it('exports no never-list from the agent rules, and has no never_list error', () => {
    expect(Object.keys(rules).filter((k) => /never/i.test(k))).toEqual([])
    expect(ERROR_CATALOG.map((e) => e.code)).not.toContain('never_list')
  })

  it('lets a publisher-owned token add and edit a donation form section, as the builder does', async () => {
    const w = await world()
    const pat = addToken(w, { name: 'Kate', access: 'draft', ownerUserId: w.publisher.id })
    const added = call(w, 'add_component', { path: '/events', type: 'DonationEmbed', props: { embed: EMB, heading: 'Give' }, reason: REASON }, pat.agent)
    expect(added.change.id).toBeTruthy()
    const form = draft(w).blocks.find((b) => b.type === 'DonationEmbed')!
    expect(form.props).toMatchObject({ embed: EMB })
    call(w, 'edit_component', { page_id: w.pageId, block_id: form.id, props: { heading: 'Give today' }, reason: REASON }, pat.agent)
    expect(draft(w).blocks.find((b) => b.id === form.id)!.props).toMatchObject({ heading: 'Give today' })
    call(w, 'remove_component', { page_id: w.pageId, block_id: form.id, reason: REASON }, pat.agent)
    expect(draft(w).blocks.some((b) => b.type === 'DonationEmbed')).toBe(false)
  })

  it('lets a token set badge HTML and a form binding when its owner could', async () => {
    const w = await world()
    const badge = '<div id="TA_rated696" class="TA_rated"></div>'
    call(w, 'add_component', { path: '/events', type: 'TrustStrip', props: { heading: 'Marks', items: [{ name: 'Tripadvisor', badgeHtml: badge }] }, reason: REASON })
    const strip = draft(w).blocks.find((b) => b.type === 'TrustStrip')!
    expect(strip.props).toMatchObject({ items: [{ badgeHtml: badge }] })
    const other = '<div id="TA_other" class="TA_rated"></div>'
    call(w, 'edit_component', { page_id: w.pageId, block_id: strip.id, props: { items: [{ name: 'Tripadvisor', badgeHtml: other }] }, reason: REASON })
    expect(draft(w).blocks.find((b) => b.id === strip.id)!.props).toMatchObject({ items: [{ badgeHtml: other }] })
  })

  it('lets create_page and create_pages include a donation form', async () => {
    const w = await world()
    call(w, 'create_page', { title: 'Give', page_type: 'standard', slug: 'give', sections: [{ type: 'DonationEmbed', props: { embed: EMB } }], reason: REASON })
    call(w, 'create_pages', { pages: [{ title: 'Give more', page_type: 'standard', slug: 'give-more', sections: [{ type: 'DonationEmbed', props: { embed: EMB } }] }], reason: REASON })
    const types = call(w, 'list_page_types', {}).page_types
    expect(types.find((t: any) => t.key === 'standard').allowed_section_types).toContain('DonationEmbed')
  })

  it('has no never_list in get_site', async () => {
    const w = await world()
    expect(JSON.stringify(call(w, 'get_site', {}))).not.toMatch(/never.list/i)
  })

  it('keeps the role gate that applies to everyone: an editor manages embeds, a publisher cannot, in the builder and through a token', async () => {
    const w = await world()
    expect(() => createEmbed(w.ctx, w.publisher, { provider: 'tally', name: 'X', config: { formId: 'abc' } })).toThrow()
    expect(createEmbed(w.ctx, w.editor, { provider: 'tally', name: 'X', config: { formId: 'abc' } }).id).toBeTruthy()
    const pub = addToken(w, { name: 'Pat', access: 'draft', ownerUserId: w.publisher.id })
    expect(await code(() => call(w, 'create_embed', { provider: 'tally', name: 'Y', config: { formId: 'abd' }, reason: REASON }, pub.agent))).toBe('forbidden')
    const ed = addToken(w, { name: 'Ed', access: 'draft', ownerUserId: w.editor.id })
    expect(await code(() => call(w, 'create_embed', { provider: 'tally', name: 'Y', config: { formId: 'abd' }, reason: REASON }, ed.agent))).toBe('ok')
  })

  it('refuses things the owner cannot do with forbidden, never never_list', async () => {
    const w = await world()
    const ed = addToken(w, { name: 'Ed', access: 'draft', ownerUserId: w.editor.id })
    expect(await code(() => call(w, 'update_settings', { patch: { name: 'X' }, reason: REASON }, ed.agent))).toBe('forbidden')
  })

  it('says nothing about a never-list in the tool docs or the gateway guide', () => {
    for (const file of ['docs/agent-gateway-tools.md', 'docs/agent-gateway.md', 'server/services/agent/mcp-docs.ts', 'server/services/agent/operations.ts']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/never_list|never-list|NEVER-LIST/)
    }
  })
})
