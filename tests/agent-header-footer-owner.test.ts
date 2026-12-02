// Agents can change the header and footer as their owner could (#23/#25): the header button, style, appearance and menu, and the footer appearance.
import { describe, expect, it } from 'vitest'
import { callOperation } from '../server/services/agent/operations'
import { publishSitePart } from '../server/services/publish-now'
import { createSitePart, editSitePart } from '../server/services/site-parts'
import { defaultSitePartDoc } from '../shared/site-parts'
import { PUBLISH_ALL, code, drain, world, type World } from './agent-helpers'

const REASON = 'The owner asked for this in chat'
const call = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any

async function withParts(rules: unknown[] = PUBLISH_ALL) {
  const w = await world(rules)
  const header = createSitePart(w.ctx, 'header', 'header', 'Header')
  editSitePart(w.ctx, w.admin, header, 0, { ...(defaultSitePartDoc('header') as object), cta: null } as never)
  publishSitePart(w.ctx, w.admin, header)
  const footer = createSitePart(w.ctx, 'footer', 'footer', 'Footer')
  publishSitePart(w.ctx, w.admin, footer)
  createSitePart(w.ctx, 'menu', 'secondary', 'Secondary menu')
  await drain(w)
  return w
}

describe('set_header as the owner', () => {
  it('creates the header button with a heart on a header that has none, then replaces and removes it', async () => {
    const w = await withParts()
    expect(call(w, 'get_site_part', { kind: 'header' }).document.cta).toBeNull()
    const r = call(w, 'set_header', { button: { label: 'Give food', page_id: w.pageId, icon: 'heart' }, over_hero: true, reason: REASON })
    expect(r.result.changed).toEqual(['cta', 'overHero'])
    expect(r.result.header_now.cta).toEqual({ label: 'Give food', target: { type: 'page', pageId: w.pageId }, icon: 'heart' })
    expect(r.change.targets[0].actions).toEqual(['edit_header'])
    const replaced = call(w, 'set_header', { button: { label: 'Donate', url: 'https://example.org/give' }, change_id: r.change.id, reason: REASON })
    expect(replaced.result.header_now.cta).toEqual({ label: 'Donate', target: { type: 'url', url: 'https://example.org/give' } })
    const hearted = call(w, 'set_header', { icon: 'heart', change_id: r.change.id, reason: REASON })
    expect(hearted.result.header_now.cta.icon).toBe('heart')
    const removed = call(w, 'set_header', { button: null, change_id: r.change.id, reason: REASON })
    expect(removed.result.header_now.cta).toBeNull()
    expect(removed.result.header_now.overHero).toBe(true)
  })

  it('sets style, appearance and an existing menu, and refuses a missing menu or a bad button', async () => {
    const w = await withParts()
    const r = call(w, 'set_header', { style: 'centred', appearance: 'dark', menu_key: 'secondary', reason: REASON })
    expect(r.result.changed).toEqual(['style', 'appearance', 'menuKey'])
    expect(r.result.header_now).toMatchObject({ style: 'centred', appearance: 'dark', menuKey: 'secondary' })
    expect(await code(() => call(w, 'set_header', { menu_key: 'nope', reason: REASON }))).toBe('validation_failed')
    for (const button of [{ label: 'Both', url: '/a', page_id: w.pageId }, { label: 'Neither' }, { label: 'Bad', url: 'javascript:alert(1)' }]) {
      expect(await code(() => call(w, 'set_header', { button, reason: REASON })), JSON.stringify(button)).toBe('validation_failed')
    }
    expect(await code(() => call(w, 'set_header', { style: 'tiny', reason: REASON }))).toBe('validation_failed')
    // a heart with no button and no new button still fails
    const bare = await withParts()
    expect(await code(() => call(bare, 'set_header', { icon: 'heart', reason: REASON }))).toBe('validation_failed')
  })

  it('publishes the new button live, and a deny rule for edit_header still refuses it', async () => {
    const w = await withParts()
    const r = call(w, 'set_header', { button: { label: 'Give food', page_id: w.pageId }, reason: REASON })
    expect(r.if_you_publish.outcome).toBe('goes_live')
    call(w, 'publish_change', { change_id: r.change.id })
    await drain(w)
    expect(call(w, 'get_site_part', { kind: 'header' }).document.cta.label).toBe('Give food')
    const denied = await withParts([{ label: 'Leave the header', actions: ['edit_header'], result: 'deny' }])
    expect(await code(() => call(denied, 'set_header', { button: { label: 'Give', url: '/give' }, reason: REASON }))).toBe('rule_denied')
  })
})

describe('set_footer appearance', () => {
  it('switches the footer to dark and back, keeping everything else', async () => {
    const w = await withParts()
    const before = call(w, 'get_site_part', { kind: 'footer' }).document
    const dark = call(w, 'set_footer', { appearance: 'dark', reason: REASON })
    expect(dark.result.changed).toEqual(['appearance'])
    expect(dark.result.footer_now).toEqual({ ...before, appearance: 'dark' })
    const light = call(w, 'set_footer', { appearance: 'light', change_id: dark.change.id, reason: REASON })
    expect(light.result.footer_now.appearance).toBe('light')
    expect(await code(() => call(w, 'set_footer', { appearance: 'purple', reason: REASON }))).toBe('validation_failed')
  })
})
