// Plugin settings and CSS are pinned on each release, like brandVersionId, and a rollback puts them back.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { writeTarGz } from '../shared/plugins/archive'
import { pluginSettings, releases } from '../server/db/schema'
import { runJobsOnce } from '../server/services/jobs'
import { applyPageOps, createPage } from '../server/services/pages'
import { installPluginArchive } from '../server/services/plugins/install'
import { savePluginCss, savePluginSettings } from '../server/services/plugins/lifecycle'
import { clearPluginRuntimes, getPluginRuntime } from '../server/services/plugins/runtime'
import { createPublishHandler, currentRelease, rollbackSite, type WriteReleaseInput } from '../server/services/publish'
import { publishPage } from '../server/services/publish-now'
import { setBlockRegistry } from '../server/utils/state'
import { setup } from './helpers'

afterEach(() => {
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
})

const writes: WriteReleaseInput[] = []
const writer = { writeRelease: (input: WriteReleaseInput) => { writes.push(input) }, switchCurrent() {} }
const handlers = { publish: createPublishHandler(writer), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }
const drain = async (s: ReturnType<typeof setup>) => { while (await runJobsOnce(s.ctx, handlers)) {} }

function pack() {
  const manifest = {
    id: 'pin-note', name: 'Pin note', version: '1.0.0', sitebuilder: '>=0.1.0 <0.3.0', permissions: ['blocks', 'settings'],
    csp: { img: [], frame: [], script: [], connect: [], font: [] },
    settings: { type: 'object', fields: { tone: { type: 'string', max: 20, default: 'calm' } } },
    blocks: [{ type: 'Note', v: 1, label: 'Note', category: 'Text', props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } }, template: 'note.html', example: { heading: 'Hello' } }],
  }
  return writeTarGz([
    { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(manifest)) },
    { path: 'note.html', bytes: Buffer.from('<section class="note">{{heading}} {{tone}}</section>') },
  ])
}

async function live(s: ReturnType<typeof setup>, title: string) {
  const { page } = createPage(s.ctx, s.editor, { title, template: 'standard' })
  applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: title } } }])
  publishPage(s.ctx, s.admin2, page.id)
  await drain(s)
  return page
}

const saved = (s: ReturnType<typeof setup>) => s.ctx.db.select().from(pluginSettings).where(eq(pluginSettings.pluginId, 'pin-note')).get()

describe('plugin settings pinned on releases', () => {
  it('stamps settings and CSS, re-renders when they change, and a rollback restores them', async () => {
    const s = setup()
    const row = await installPluginArchive(s.ctx, s.admin2, pack(), null)
    if (row.status !== 'enabled') throw new Error(row.status)
    await savePluginSettings(s.ctx, s.editor, row.id, { tone: 'warm' })
    await savePluginCss(s.ctx, s.editor, row.id, '.note { color: #111111; }')
    const a = await live(s, 'A')
    const first = currentRelease(s.ctx)!
    expect(first.manifest.pluginSettings).toEqual({ 'pin-note': { doc: { tone: 'warm' }, css: '.note { color: #111111; }' } })

    await savePluginCss(s.ctx, s.editor, row.id, '.note { color: #222222; }')
    await savePluginSettings(s.ctx, s.editor, row.id, { tone: 'bright' })
    await drain(s)
    expect(currentRelease(s.ctx)!.manifest.pluginSettings!['pin-note']).toEqual({ doc: { tone: 'bright' }, css: '.note { color: #222222; }' })

    // A change the rebuild job has not picked up yet: the next publish re-renders every page so it matches its pin.
    s.ctx.db.update(pluginSettings).set({ css: '.note { color: #333333; }' }).where(eq(pluginSettings.pluginId, 'pin-note')).run()
    writes.length = 0
    await live(s, 'B')
    expect(writes.at(-1)!.changedPageIds).toContain(a.id)
    expect(currentRelease(s.ctx)!.manifest.pluginSettings!['pin-note']!.css).toBe('.note { color: #333333; }')

    await rollbackSite(s.ctx, s.admin, first.id, 'The new note colour broke contrast')
    expect(saved(s)).toMatchObject({ doc: { tone: 'warm' }, css: '.note { color: #111111; }' })
    expect(getPluginRuntime('pin-note/Note', s.ctx.siteId)?.siteCss).toBe('.note { color: #111111; }')
    expect(currentRelease(s.ctx)!.manifest.pluginSettings!['pin-note']!.css).toBe('.note { color: #111111; }')
  })

  it('a release from before the pin leaves plugin settings alone on rollback', async () => {
    const s = setup()
    const row = await installPluginArchive(s.ctx, s.admin2, pack(), null)
    if (row.status !== 'enabled') throw new Error(row.status)
    await live(s, 'A')
    const old = currentRelease(s.ctx)!
    const manifest = structuredClone(old.manifest)
    delete manifest.pluginSettings
    s.ctx.db.update(releases).set({ manifest }).where(eq(releases.id, old.id)).run()
    await savePluginCss(s.ctx, s.editor, row.id, '.note { color: #444444; }')
    await drain(s)
    await rollbackSite(s.ctx, s.admin, old.id, 'Back to before')
    expect(saved(s)?.css).toBe('.note { color: #444444; }')
  })
})
