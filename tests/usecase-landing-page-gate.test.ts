// The landing-page gate (Spencer, 2 Dec 2026 08:48 BKK): "a full page construction from scratch that would involve new
// template creation and new plugin creation ... can a fully unique new page be created and the reusable blocks be
// created as templates/plugin."
// Everything here runs as tokens through the agent gateway (callOperation, the same code MCP and REST call). The
// editor's token does the building. An admin's token installs the plugin, because installing plugin code is an
// admin action (Spencer: editor and up for plugin settings and CSS, admin only to install or remove).
// The tools are main's full-equality admin tools (define_page_type, install_plugin, save_plugin_settings, set_plugin_css).
// Any address counts for publish (Spencer, 2 Dec 2026): a GUID test address publishes like any other.
// No person-only shortcut is used after the site is set up: the only direct service call is the admin adding the
// site's existing donation form, which is what "using an existing embed" means.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { can } from '../shared/roles'
import { richTextFromParagraphs } from '../shared/richtext'
import { callOperation } from '../server/services/agent/operations'
import { runJobsOnce } from '../server/services/jobs'
import { savePluginCss, savePluginSettings } from '../server/services/plugins/lifecycle'
import { clearPluginRuntimes } from '../server/services/plugins/runtime'
import { createPublishHandler } from '../server/services/publish'
import { createFileReleaseWriter, readCurrentReleaseId } from '../server/services/release'
import { createEmbed } from '../server/services/site'
import { editTemplate, getTemplate, listTemplates } from '../server/services/templates'
import { setBlockRegistry } from '../server/utils/state'
import { pluginActions } from '../app/utils/plugin-actions'
import { addToken, code, world, type World } from './agent-helpers'

const roots: string[] = []
afterEach(() => {
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const REASON = 'Kate asked for the winter appeal landing page.'
const HERO = 'campaign-kit/CampaignHero'
const PAGE_TYPE = 'campaign-landing'
const PLUGIN_CSS = '.campaign-hero .kicker { letter-spacing: 0.2em; }'
const SECTION_CSS = '.campaign-hero h2 { color: #0b3d2e; }'

// A new declarative plugin, written from scratch as text files (no manifest "agent" fields at all).
const PLUGIN_FILES = {
  'plugin.json': JSON.stringify({
    id: 'campaign-kit',
    name: 'Campaign kit',
    version: '1.0.0',
    sitebuilder: '>=0.1.0 <0.2.0',
    permissions: ['blocks', 'settings'],
    csp: { img: [], frame: [], script: [], connect: [], font: [] },
    settings: { type: 'object', fields: { kicker: { type: 'string', max: 40, default: 'Appeal' } } },
    blocks: [
      {
        type: 'CampaignHero',
        v: 1,
        label: 'Campaign hero',
        category: 'Calls to action',
        props: {
          type: 'object',
          fields: {
            heading: { type: 'string', max: 80, required: true },
            lede: { type: 'string', max: 200, required: true },
          },
        },
        template: 'hero.html',
        css: 'hero.css',
        example: { heading: 'Keep them warm', lede: 'One gift buys a blanket.' },
      },
    ],
  }),
  'hero.html': '<section class="campaign-hero"><p class="kicker">{{kicker}}</p><h2>{{heading}}</h2><p class="lede">{{lede}}</p></section>',
  'hero.css': '.campaign-hero { padding: 3rem 1rem; }',
}

const text = (s: string) => ({ type: 'RichText', props: { content: richTextFromParagraphs([s]) } })

async function gateSite() {
  const w = await world()
  const root = mkdtempSync(join(tmpdir(), 'sb-landing-gate-'))
  roots.push(root)
  const handlers = { publish: createPublishHandler(createFileReleaseWriter(root, { keep: 10 })), purge_cache: { run: () => ({}) }, send_email: { run: () => ({}) } }
  const drain = async () => {
    for (let i = 0; i < 20; i++) if ((await runJobsOnce(w.ctx, handlers)) === 0) return
  }
  // The site's existing donation form, added once by an admin under Forms and embeds.
  const form = createEmbed(w.ctx, w.admin2, { provider: 'virtuous', name: 'Winter appeal form', config: { formId: 'winter2026' } })
  const editor = addToken(w, { name: 'Kate assistant (editor)', access: 'draft', ownerUserId: w.editor.id }).agent
  const approver = addToken(w, { name: 'Priya assistant (admin)', access: 'draft', ownerUserId: w.admin2.id }).agent
  const as = (agent: typeof editor) => (name: string, input: Record<string, unknown>) => callOperation(w.ctx, agent, name, input) as any
  const live = (path: string) => readFileSync(join(root, 'releases', readCurrentReleaseId(root)!, path.replace(/^\//, ''), 'index.html'), 'utf8')
  return { w, root, drain, embedId: form.id, editor, approver, ed: as(editor), ap: as(approver), as, live }
}
type Gate = Awaited<ReturnType<typeof gateSite>>

const isLive = (w: World, pageId: string) => (callOperation(w.ctx, w.agent, 'get_page', { page_id: pageId }) as any).page.is_live as boolean

async function installPlugin(g: Gate) {
  // Installing plugin code is admin only: the editor's token is refused, the admin's token installs it.
  expect(await code(() => g.ed('install_plugin', { files: PLUGIN_FILES, reason: REASON }))).toBe('forbidden')
  expect(g.w.ctx.registry.has(HERO)).toBe(false)
  const installed = await g.ap('install_plugin', { files: PLUGIN_FILES, reason: 'Priya checked the files.' })
  expect(installed).toMatchObject({ status: 'enabled', pluginId: 'campaign-kit' })
  expect(g.w.ctx.registry.has(HERO)).toBe(true)
}

async function styleAndSetUp(g: Gate) {
  await g.ed('save_plugin_settings', { plugin_id: 'campaign-kit', settings: { kicker: 'Winter appeal 2026' }, reason: REASON })
  await g.ed('set_plugin_css', { plugin_id: 'campaign-kit', css: PLUGIN_CSS, reason: REASON })
  const listed = (await g.ed('list_plugins', {})).plugins.find((p: any) => p.pluginId === 'campaign-kit')
  expect(listed).toMatchObject({ status: 'enabled', css: PLUGIN_CSS })
  const made = await g.ed('define_page_type', {
    key: PAGE_TYPE,
    rules: {
      label: 'Campaign landing',
      allowedBlocks: [HERO, 'RichText', 'Quote', 'DonationEmbed', 'CallToAction'],
      requiredBlocks: [HERO, 'DonationEmbed'],
      startingBlocks: [],
    },
    reason: REASON,
  })
  expect(made).toMatchObject({ key: PAGE_TYPE })
  await g.ed('make_page_type_live', { key: PAGE_TYPE, reason: REASON })
  await g.drain()
  expect(g.ed('list_page_types', {}).page_types.map((t: any) => t.key)).toContain(PAGE_TYPE)
}

function landing(g: Gate, input: { title: string; slug: string; heading: string; lede: string; story: string; quote: string }) {
  return g.ed('create_page', {
    title: input.title,
    page_type: PAGE_TYPE,
    slug: input.slug,
    sections: [
      { type: HERO, props: { heading: input.heading, lede: input.lede } },
      text(input.story),
      { type: 'Quote', props: { text: input.quote, attribution: 'A volunteer' } },
      { type: 'DonationEmbed', props: { heading: 'Give now', embed: g.embedId, anchor: 'donate' } },
    ],
    reason: REASON,
  })
}

describe('landing-page gate: a unique page, its template and its plugin, built from scratch by tokens', () => {
  it('editor token builds plugin settings + CSS, a new page type, and a unique live page; a GUID address is an address too', async () => {
    const g = await gateSite()
    const site = g.ed('get_site', {})
    expect(site.you.owner_role).toBe('editor')
    expect(site.you.can_update).toEqual(expect.arrayContaining(['pages', 'templates', 'plugin_settings']))
    expect(site.you.cannot_update).toEqual(expect.arrayContaining(['plugins', 'branding']))
    expect(g.ed('get_brand', {}).doc).toBeTruthy()

    await installPlugin(g)
    await styleAndSetUp(g)

    const guid = randomUUID()
    const made = landing(g, {
      title: 'Winter warmth appeal',
      slug: guid,
      heading: 'Nobody should sleep cold this winter',
      lede: 'Forty pounds buys a sleeping bag and a hot meal.',
      story: 'Last January our outreach team met Dan at 2am on the bridge.',
      quote: 'The blanket was the first warm thing I had held in weeks.',
    })
    const pageId = made.result.page_id
    const changeId = made.change.id
    expect(made.result.path).toBe(`/${guid}`)
    expect(made.result.page_type).toBe(PAGE_TYPE)

    const hero = g.ed('get_page', { page_id: pageId }).sections.find((s: any) => s.type === HERO)
    // Section CSS needs design.css (admin, ADR 0019 as amended on main): the editor's token is refused, as in the builder.
    expect(await code(() => g.ed('set_block_css', { page_id: pageId, block_id: hero.block_id, css: SECTION_CSS, change_id: changeId, reason: REASON }))).toBe('forbidden')

    // Any address will do (Spencer, 2 Dec 2026): the GUID one publishes like any other.
    expect(g.ed('publish_change', { change_id: changeId }).result.published).toBe(true)
    await g.drain()
    expect(isLive(g.w, pageId)).toBe(true)
    expect(g.live(`/${guid}`)).toContain('Nobody should sleep cold this winter')

    // Moving it to its real address is an edit and a publish, like in the builder. The admin's token adds the section CSS.
    const moved = g.ed('set_page_details', { page_id: pageId, slug: 'winter-warmth', reason: REASON })
    expect(g.ed('publish_change', { change_id: moved.change.id }).result.published).toBe(true)
    await g.drain()
    const styled = g.ap('set_block_css', { page_id: pageId, block_id: hero.block_id, css: SECTION_CSS, reason: REASON })
    expect(g.ap('publish_change', { change_id: styled.change.id }).result.published).toBe(true)
    await g.drain()
    expect(isLive(g.w, pageId)).toBe(true)

    const html = g.live('/winter-warmth')
    // The plugin block, with its saved setting.
    expect(html).toContain(`data-sb-plugin="${HERO}"`)
    expect(html).toContain('Nobody should sleep cold this winter')
    expect(html).toContain('Winter appeal 2026')
    // The template layout: hero, story, quote, then the existing donation form.
    const at = (needle: string) => html.indexOf(needle)
    expect(at('Nobody should sleep cold')).toBeLessThan(at('Last January our outreach'))
    expect(at('Last January our outreach')).toBeLessThan(at('The blanket was the first'))
    expect(at('The blanket was the first')).toBeLessThan(at('data-vform="winter2026"'))
    // The CSS: the package's own, the editor's plugin CSS (scoped to the block), and the admin's per-section CSS.
    expect(html).toMatch(/padding:\s*3rem 1rem/)
    expect(html).toMatch(/\[data-sb-plugin="campaign-kit\/CampaignHero"\][^{]*\.kicker\s*\{\s*letter-spacing:\s*0?\.2em/)
    expect(html).toContain(`[data-sb-css="${hero.block_id}"]`)
    expect(html).toContain('#0b3d2e')
  })

  it('the page type is enforced: a page without its donation form cannot go live', async () => {
    const g = await gateSite()
    await installPlugin(g)
    await styleAndSetUp(g)
    const r = g.ed('create_page', { title: 'Half a page', page_type: PAGE_TYPE, slug: 'half-a-page', sections: [{ type: HERO, props: { heading: 'Half', lede: 'No form here.' } }], reason: REASON })
    expect(await code(() => g.ed('publish_change', { change_id: r.change.id }))).toBe('validation_failed')
    await g.drain()
    expect(isLive(g.w, r.result.page_id)).toBe(false)
  })

  it('a second page reuses the same page type and plugin with different copy', async () => {
    const g = await gateSite()
    await installPlugin(g)
    await styleAndSetUp(g)
    const first = landing(g, { title: 'Winter warmth appeal', slug: 'winter-warmth', heading: 'Nobody should sleep cold this winter', lede: 'Forty pounds buys a sleeping bag.', story: 'Dan on the bridge.', quote: 'The blanket was warm.' })
    g.ed('publish_change', { change_id: first.change.id })
    const second = landing(g, { title: 'Spring lambing appeal', slug: 'spring-lambing', heading: 'Help a farm through lambing night', lede: 'Twenty pounds keeps a heat lamp on all night.', story: 'At Hill Farm the ewes start at midnight.', quote: 'We lost none this year.' })
    g.ed('publish_change', { change_id: second.change.id })
    await g.drain()
    const one = g.live('/winter-warmth')
    const two = g.live('/spring-lambing')
    expect(two).toContain(`data-sb-plugin="${HERO}"`)
    expect(two).toContain('Help a farm through lambing night')
    expect(two).toContain('Winter appeal 2026')
    expect(two).not.toContain('Nobody should sleep cold')
    expect(one).not.toContain('Help a farm through lambing night')
    expect(two).toMatch(/\.kicker\s*\{\s*letter-spacing/)
    expect(g.ed('get_page', { page_id: second.result.page_id }).page.page_type).toBe(PAGE_TYPE)
  })

  it("a publisher's token uses the page type and plugin, but cannot change the page type or the plugin (403), and the GUI shows the same", async () => {
    const g = await gateSite()
    await installPlugin(g)
    await styleAndSetUp(g)
    const kate = addToken(g.w, { name: 'Pat assistant (publisher)', access: 'draft', ownerUserId: g.w.publisher.id }).agent
    const pub = g.as(kate)
    const r = pub('create_page', {
      title: 'Pat appeal',
      page_type: PAGE_TYPE,
      slug: 'pat-appeal',
      sections: [
        { type: HERO, props: { heading: 'Pat writes this one', lede: 'Same blocks, Pat copy.' } },
        { type: 'DonationEmbed', props: { heading: 'Give', embed: g.embedId } },
      ],
      reason: REASON,
    })
    expect(pub('publish_change', { change_id: r.change.id }).result.published).toBe(true)
    await g.drain()
    expect(g.live('/pat-appeal')).toContain('Pat writes this one')

    const before = { rules: JSON.stringify(getTemplate(g.w.ctx, listTemplates(g.w.ctx).find((t) => t.key === PAGE_TYPE)!.id).doc) }
    expect(await code(() => pub('update_page_type', { key: PAGE_TYPE, set: { label: 'Mine', allowedBlocks: ['RichText'] }, reason: REASON }))).toBe('forbidden')
    expect(await code(() => pub('define_page_type', { key: 'pat-type', rules: { label: 'Mine', allowedBlocks: ['RichText'] }, reason: REASON }))).toBe('forbidden')
    expect(await code(() => pub('save_plugin_settings', { plugin_id: 'campaign-kit', settings: { kicker: 'Pat' }, reason: REASON }))).toBe('forbidden')
    const second = addToken(g.w, { name: 'Pat second', access: 'draft', ownerUserId: g.w.publisher.id }).agent
    expect(await code(() => callOperation(g.w.ctx, second, 'set_plugin_css', { plugin_id: 'campaign-kit', css: 'h2 { color: red; }', reason: REASON }))).toBe('forbidden')
    expect(await code(() => callOperation(g.w.ctx, second, 'install_plugin', { files: PLUGIN_FILES, reason: REASON }))).toBe('forbidden')
    expect(await code(() => g.ed('set_plugin_enabled', { plugin_id: 'campaign-kit', enabled: false, reason: REASON }))).toBe('forbidden')
    expect(await code(() => g.ed('remove_plugin', { plugin_id: 'campaign-kit', reason: REASON }))).toBe('forbidden')
    expect(JSON.stringify(getTemplate(g.w.ctx, listTemplates(g.w.ctx).find((t) => t.key === PAGE_TYPE)!.id).doc)).toBe(before.rules)
    expect((await g.ed('list_plugins', {})).plugins.find((p: any) => p.pluginId === 'campaign-kit')).toMatchObject({ css: PLUGIN_CSS })

    // The GUI is the same can(): the services refuse Pat, the screens hide the forms.
    expect(await code(() => savePluginSettings(g.w.ctx, g.w.publisher, 'campaign-kit', { kicker: 'Pat' }))).toBe('forbidden')
    expect(await code(() => savePluginCss(g.w.ctx, g.w.publisher, 'campaign-kit', 'h2 { color: red; }'))).toBe('forbidden')
    expect(await code(() => editTemplate(g.w.ctx, g.w.publisher, listTemplates(g.w.ctx).find((t) => t.key === PAGE_TYPE)!.id, 0, { label: 'x', allowedBlocks: ['RichText'] } as never))).toBe('forbidden')
    expect(pluginActions(g.w.publisher)).toEqual({ configure: false, install: false })
    expect(pluginActions(g.w.editor)).toEqual({ configure: true, install: false })
    expect(pluginActions(g.w.admin)).toEqual({ configure: true, install: true })
    // settings-areas.ts imports a .vue type, so it is read as text here.
    expect(readFileSync(new URL('../app/utils/settings-areas.ts', import.meta.url), 'utf8')).toMatch(/to: '\/settings\/plugins'[^}]*need: 'plugin\.configure'/)
    expect(can(g.w.publisher, 'template.edit')).toBe(false)
  })
})
