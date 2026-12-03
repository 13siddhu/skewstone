// Multisite stage 4 (ADR 0025): gate test 5. Plugin registries and block runtimes are per site. A plugin installed on
// A never appears on B; two versions of one plugin coexist in one process; settings and CSS stay with their site.
import { afterEach, describe, expect, it } from 'vitest'
import { installPluginArchive } from '../../server/services/plugins/install'
import { clearPluginRuntimes, getPluginRuntime, pluginRuntimesFor, setDefaultPluginSite } from '../../server/services/plugins/runtime'
import { setBlockRegistry } from '../../server/utils/state'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { writeTarGz } from '../../shared/plugins/archive'
import { setup } from '../helpers'

afterEach(() => {
  setDefaultPluginSite(null)
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
})

function pack(id: string, version: string, css: string) {
  const manifest = {
    id,
    name: id,
    version,
    sitebuilder: '>=0.1.0 <0.2.0',
    permissions: ['blocks'],
    csp: { img: [], frame: [], script: [], connect: [], font: [] },
    blocks: [{
      type: 'Note',
      v: 1,
      label: 'Note',
      category: 'Text',
      props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } },
      template: 'note.html',
      css: 'note.css',
      example: { heading: 'Hello' },
    }],
  }
  return writeTarGz([
    { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(manifest)) },
    { path: 'note.html', bytes: Buffer.from('<section class="note">{{ heading }}</section>') },
    { path: 'note.css', bytes: Buffer.from(css) },
  ])
}

describe('gate test 5: per-site plugins', () => {
  it('a plugin installed only on A is absent from B’s registry and runtimes, and installing on A leaves B unchanged', async () => {
    const a = setup()
    const b = setup()
    expect(a.ctx.siteId).not.toBe(b.ctx.siteId)
    setDefaultPluginSite(a.ctx.siteId)
    await installPluginArchive(a.ctx, a.admin, pack('hello-note', '1.0.0', '.note{color:red}'), null)
    expect(a.ctx.registry.has('hello-note/Note')).toBe(true)
    expect(b.ctx.registry.has('hello-note/Note')).toBe(false)
    expect(getPluginRuntime('hello-note/Note', a.ctx.siteId)).toBeDefined()
    expect(pluginRuntimesFor(b.ctx.siteId)).toBeUndefined()
    await installPluginArchive(b.ctx, b.admin, pack('other-note', '1.0.0', '.note{color:blue}'), null)
    expect(getPluginRuntime('hello-note/Note', b.ctx.siteId)).toBeUndefined()
    expect(getPluginRuntime('other-note/Note', a.ctx.siteId)).toBeUndefined()
    expect(a.ctx.registry.has('other-note/Note')).toBe(false)
    expect(Object.keys(pluginRuntimesFor(b.ctx.siteId)!)).toEqual(['other-note/Note'])
  })

  it('two versions of the same plugin coexist in one process, each with its own CSS', async () => {
    const a = setup()
    const b = setup()
    setDefaultPluginSite(a.ctx.siteId)
    await installPluginArchive(a.ctx, a.admin, pack('hello-note', '1.0.0', '.note{color:red}'), null)
    await installPluginArchive(b.ctx, b.admin, pack('hello-note', '2.0.0', '.note{color:blue}'), null)
    const onA = getPluginRuntime('hello-note/Note', a.ctx.siteId)!
    const onB = getPluginRuntime('hello-note/Note', b.ctx.siteId)!
    expect(onA.css).toContain('red')
    expect(onB.css).toContain('blue')
    // Site-less callers still mean the default site (#1).
    expect(getPluginRuntime('hello-note/Note')?.css).toContain('red')
  })
})
