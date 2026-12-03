// Add-panel headings: a plugin may declare its own heading (core 0.1.1+); category stays one of the six.
import { describe, expect, it } from 'vitest'
import { pluginCatalog } from '../server/services/plugins/catalog'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { blockDefinitions, parseManifest } from '../shared/plugins/manifest'
import { groupCatalog } from '../app/utils/block-fields'

const files = new Map([['note.html', Buffer.from('<p>{{heading}}</p>')]])
function raw(block: Record<string, unknown> = {}, sitebuilder = '>=0.1.1 <0.2.0') {
  return {
    id: 'hello-note', name: 'Hello note', version: '1.0.0', sitebuilder, permissions: ['blocks'],
    csp: { img: [], frame: [], script: [], connect: [], font: [] },
    blocks: [{ type: 'Note', v: 1, label: 'Note', category: 'Text', props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } }, template: 'note.html', example: { heading: 'Hi' }, ...block }],
  }
}

describe('plugin Add-panel heading', () => {
  it('accepts a heading with a 0.1.1+ range and carries it to the catalog', () => {
    const parsed = parseManifest(raw({ heading: 'Fundraising' }), files)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.manifest.blocks[0]!.heading).toBe('Fundraising')
    const [block] = pluginCatalog(createDefaultRegistry(blockDefinitions(parsed.value.manifest, 'self')))
    expect(block).toMatchObject({ category: 'Text', group: 'Fundraising' })
  })

  it('refuses a heading when the range still allows core 0.1.0, and a bad heading', () => {
    const old = parseManifest(raw({ heading: 'Fundraising' }, '>=0.1.0 <0.2.0'), files)
    expect(old.ok).toBe(false)
    if (!old.ok) expect(old.issues.map((i) => i.path)).toContain('sitebuilder')
    const bad = parseManifest(raw({ heading: '<b>x</b>' }), files)
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.issues.map((i) => i.path)).toContain('blocks.0.heading')
  })

  it('a package without heading is unchanged, and old ranges still parse', () => {
    expect(parseManifest(raw({}, '>=0.1.0 <0.2.0'), files).ok).toBe(true)
  })

  it('groups the built-in headings in order, then plugin headings A to Z', () => {
    const groups = groupCatalog([
      { type: 'a/Z', category: 'Text', group: 'Zoo' },
      { type: 'Embed', category: 'Embeds' },
      { type: 'RichText', category: 'Text' },
      { type: 'b/Y', category: 'Text', group: 'Appeals' },
      { type: 'Hero', category: 'Headers' },
      { type: 'c/T', category: 'Text' },
    ])
    expect(groups.map(([g]) => g)).toEqual(['Headers', 'Text', 'Embeds', 'Appeals', 'Zoo'])
    expect(groups[1]![1].map((i) => i.type)).toEqual(['RichText', 'c/T'])
  })
})
