// Installing a plugin allows its sections on every page type: nobody has to tick them per page type first.
import { afterEach, describe, expect, it } from 'vitest'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { writeTarGz } from '../shared/plugins/archive'
import { callOperation } from '../server/services/agent/operations'
import { installPluginArchive } from '../server/services/plugins/install'
import { clearPluginRuntimes } from '../server/services/plugins/runtime'
import { editTemplate, getTemplate, getTemplateRules, listTemplates } from '../server/services/templates'
import { publishTemplate } from '../server/services/publish-now'
import { setBlockRegistry } from '../server/utils/state'
import { PUBLISH_ALL, drain, world, type World } from './agent-helpers'

afterEach(() => {
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
})

const call = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any

function block(type: string) {
  return {
    type,
    v: 1,
    label: type,
    category: 'Text',
    props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } },
    template: `${type.toLowerCase()}.html`,
    example: { heading: 'Hello' },
    agent: { writable: true },
  }
}

function manifest(id: string, version: string, types: string[]) {
  return {
    id,
    name: id,
    version,
    sitebuilder: '>=0.1.0 <0.3.0',
    permissions: ['blocks'],
    csp: { img: [] as string[], frame: [] as string[], script: [] as string[], connect: [] as string[], font: [] as string[] },
    blocks: types.map(block),
  }
}

function pack(doc: ReturnType<typeof manifest>) {
  return writeTarGz([
    { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(doc)) },
    ...doc.blocks.map((b) => ({ path: b.template, bytes: Buffer.from('<section>{{heading}}</section>') })),
  ])
}

function textFiles(doc: ReturnType<typeof manifest>) {
  const files: Record<string, string> = { 'plugin.json': JSON.stringify(doc) }
  for (const b of doc.blocks) files[b.template] = '<section>{{heading}}</section>'
  return files
}

const keys = (w: World) => listTemplates(w.ctx).map((t) => t.key)

describe('plugin sections on page types', () => {
  it('allows a new plugin\'s sections on every page type, live, with no page-type edit', async () => {
    const w = await world(PUBLISH_ALL)
    const result = await installPluginArchive(w.ctx, w.admin, pack(manifest('kit', '1.0.0', ['Note', 'Tiers'])), null)
    expect(result.status).toBe('enabled')
    if (result.status !== 'enabled') return
    expect(result.pageTypes.allowed.sort()).toEqual(keys(w).sort())
    expect(result.pageTypes.skipped).toEqual([])
    await drain(w)
    for (const key of keys(w)) expect(getTemplateRules(w.ctx, key)?.allowedBlocks).toEqual(expect.arrayContaining(['kit/Note', 'kit/Tiers']))
  })

  it('lets an agent install a plugin and use its section straight away', async () => {
    const w = await world(PUBLISH_ALL)
    const r = await call(w, 'install_plugin', { files: textFiles(manifest('agent-kit', '1.0.0', ['Note'])), reason: 'The owner asked for a note section.' })
    expect(r.pageTypes.allowed).toContain('standard')
    await drain(w)
    const added = await call(w, 'add_component', { path: '/events', type: 'agent-kit/Note', props: { heading: 'Hello' }, reason: 'Try the new section.' })
    expect(added.change.status).toBe('open')
  })

  it('leaves a page type with unpublished changes alone and says so', async () => {
    const w = await world(PUBLISH_ALL)
    const row = listTemplates(w.ctx).find((t) => t.key === 'standard')!
    const current = getTemplate(w.ctx, row.id)
    editTemplate(w.ctx, w.admin, row.id, current.revision, { ...current.doc, label: 'Standard (being edited)' })
    const result = await installPluginArchive(w.ctx, w.admin, pack(manifest('kit', '1.0.0', ['Note'])), null)
    if (result.status !== 'enabled') throw new Error('expected enabled')
    expect(result.pageTypes.skipped.map((s) => s.key)).toEqual(['standard'])
    expect(getTemplate(w.ctx, row.id).doc.label).toBe('Standard (being edited)')
    expect(getTemplate(w.ctx, row.id).doc.allowedBlocks).not.toContain('kit/Note')
  })

  it('on an upgrade only adds sections that are new, so an admin\'s untick sticks', async () => {
    const w = await world(PUBLISH_ALL)
    await installPluginArchive(w.ctx, w.admin, pack(manifest('kit', '1.0.0', ['Note'])), null)
    await drain(w)
    const row = listTemplates(w.ctx).find((t) => t.key === 'standard')!
    const current = getTemplate(w.ctx, row.id)
    editTemplate(w.ctx, w.admin, row.id, current.revision, { ...current.doc, allowedBlocks: current.doc.allowedBlocks.filter((t) => t !== 'kit/Note') })
    publishTemplate(w.ctx, w.admin, row.id)
    await drain(w)
    await installPluginArchive(w.ctx, w.admin, pack(manifest('kit', '1.1.0', ['Note', 'Tiers'])), null)
    await drain(w)
    const rules = getTemplateRules(w.ctx, 'standard')!
    expect(rules.allowedBlocks).toContain('kit/Tiers')
    expect(rules.allowedBlocks).not.toContain('kit/Note')
  })
})
