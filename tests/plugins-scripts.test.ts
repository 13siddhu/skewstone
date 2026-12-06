// Visitor scripts and the installer's choice to confirm external addresses.
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { readPluginChoices } from '../shared/choices-plugins'
import { mergeSettings, readSettings } from '../shared/settings'
import { checkPluginFiles } from '../shared/plugins/check'
import { compileTemplate } from '../shared/plugins/template'
import { contentHash } from '../shared/plugins/hash'
import { readTarGz, writeTarGz } from '../shared/plugins/archive'
import { officialKeyId, rawEd25519PublicKey, signPluginSignature, type OfficialKey } from '../shared/plugins/signature'
import { emptyPageDoc } from '../shared/page'
import { newId } from '../shared/ids'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { auditEvents, pluginProposals, plugins, sites } from '../server/db/schema'
import { createAgentToken } from '../server/services/agent/tokens'
import { previewHtml } from '../server/services/draft-preview'
import { runJobsOnce } from '../server/services/jobs'
import { applyPageOps, createPage } from '../server/services/pages'
import { shareHtml } from '../server/services/preview-share'
import { installPluginArchive } from '../server/services/plugins/install'
import { approvePlugin, disablePlugin, enablePlugin, listPlugins, uninstallPlugin } from '../server/services/plugins/lifecycle'
import { clearPluginRuntimes, type PluginBlockRuntime } from '../server/services/plugins/runtime'
import { createPublishHandler, currentRelease } from '../server/services/publish'
import { publishPage } from '../server/services/publish-now'
import { createFileReleaseWriter } from '../server/services/release'
import { htmlPathFor, renderPageHtml } from '../server/services/render'
import { setBlockRegistry } from '../server/utils/state'
import { setup } from './helpers'

const temps: string[] = []

afterEach(() => {
  delete process.env.SITEBUILDER_PLUGIN_ALLOW_TEST_KEYS
  delete process.env.SITEBUILDER_PLUGIN_EXTRA_OFFICIAL_KEYS
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function ownerMustApproveOrigins(ctx: ReturnType<typeof setup>['ctx']) {
  ctx.db.update(sites).set({ settings: { choices: { plugins: { adminConfirmsOrigins: false } } } }).where(eq(sites.id, ctx.siteId)).run()
}

function scriptDoc(over: Record<string, unknown> = {}) {
  return {
    id: 'widget-note',
    name: 'Widget note',
    version: '1.0.0',
    sitebuilder: '>=0.1.0 <0.2.0',
    permissions: ['blocks'],
    csp: { img: [] as string[], frame: [] as string[], script: [] as string[], connect: [] as string[], font: [] as string[] },
    scripts: ['assets/widget.js'],
    blocks: [{
      type: 'Note',
      v: 1,
      label: 'Note',
      category: 'Text',
      props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } },
      template: 'note.html',
      example: { heading: 'Hello' },
    }],
    ...over,
  }
}

const NOTE_HTML = '<section class="note">{{heading}}</section>'
const WIDGET_JS = 'var end = "</script>"\n'

function packScript(doc: unknown = scriptDoc()) {
  return writeTarGz([
    { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(doc)) },
    { path: 'note.html', bytes: Buffer.from(NOTE_HTML) },
    { path: 'assets/widget.js', bytes: Buffer.from(WIDGET_JS) },
  ])
}

function keypair(): { privateKey: KeyObject; raw: Buffer; listed: OfficialKey } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const raw = rawEd25519PublicKey(publicKey)
  return { privateKey, raw, listed: { id: officialKeyId(raw), publicKey: raw.toString('base64') } }
}

function signArchive(archive: Buffer, key: ReturnType<typeof keypair>) {
  const hashed = contentHash(readTarGz(archive).files)
  return Buffer.from(signPluginSignature({
    privateKey: key.privateKey,
    publicKey: key.raw,
    contentHash: hashed.raw,
    pluginId: 'widget-note',
    version: '1.0.0',
  }))
}

describe('plugin script install gates', () => {
  it('stores nothing until a self-installed script package is trusted, including for an operator', async () => {
    const s = setup()
    const archive = packScript()
    const held = await installPluginArchive(s.ctx, s.admin, archive, null)
    expect(held).toMatchObject({ status: 'needs_trust', pluginId: 'widget-note', needsOriginConfirm: false, scripts: ['assets/widget.js'] })
    expect(s.ctx.db.select().from(plugins).all()).toHaveLength(0)

    const operator = await installPluginArchive(s.ctx, { ...s.admin, isOperator: true }, archive, null)
    expect(operator.status).toBe('needs_trust')
    expect(s.ctx.db.select().from(plugins).all()).toHaveLength(0)

    const enabled = await installPluginArchive(s.ctx, s.admin, archive, null, { trustScripts: true })
    expect(enabled.status).toBe('enabled')
    expect(listPlugins(s.ctx, s.admin).plugins[0]?.scripts).toEqual(['assets/widget.js'])
  })

  it('lets an Official script package install without the trust flag', async () => {
    const key = keypair()
    process.env.SITEBUILDER_PLUGIN_ALLOW_TEST_KEYS = '1'
    process.env.SITEBUILDER_PLUGIN_EXTRA_OFFICIAL_KEYS = JSON.stringify([key.listed])
    const s = setup()
    const archive = packScript()
    const installed = await installPluginArchive(s.ctx, s.admin, archive, signArchive(archive, key))
    expect(installed).toMatchObject({ status: 'enabled', trust: 'official', pluginId: 'widget-note' })
  })

  it('keeps a disabled origin plugin operator-only until the site lets an admin turn it back on', async () => {
    const s = setup()
    ownerMustApproveOrigins(s.ctx)
    const doc = scriptDoc({ scripts: [], csp: { img: ['https://images.example'], frame: [], script: [], connect: [], font: [] } })
    const archive = writeTarGz([
      { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(doc)) },
      { path: 'note.html', bytes: Buffer.from(NOTE_HTML) },
    ])
    const pending = await installPluginArchive(s.ctx, s.admin, archive, null)
    expect(pending.status).toBe('needs_owner')
    if (pending.status !== 'needs_owner') throw new Error(pending.status)
    await approvePlugin(s.ctx, { ...s.admin, isOperator: true }, pending.id)
    await disablePlugin(s.ctx, s.admin, pending.id)
    await expect(enablePlugin(s.ctx, s.admin, pending.id)).rejects.toMatchObject({ code: 'forbidden' })
    s.ctx.db.update(sites).set({ settings: { choices: { plugins: { adminConfirmsOrigins: true } } } }).where(eq(sites.id, s.ctx.siteId)).run()
    const back = await enablePlugin(s.ctx, s.admin, pending.id)
    expect(back.status).toBe('enabled')
  })

  it('approves a proposal into an enabled plugin when the installer may confirm origins', async () => {
    const s = setup()
    const doc = scriptDoc({ id: 'proposed-img', scripts: [], csp: { img: ['https://images.example'], frame: [], script: [], connect: [], font: [] } })
    const archive = writeTarGz([
      { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(doc)) },
      { path: 'note.html', bytes: Buffer.from(NOTE_HTML) },
    ])
    const id = newId('pluginProposal', s.ctx.now().getTime())
    const { token } = createAgentToken(s.ctx, s.admin, { name: 'Night editor', access: 'draft' })
    s.ctx.db.insert(pluginProposals).values({
      id,
      siteId: s.ctx.siteId,
      tokenId: token.id,
      agentLabel: 'Night editor',
      status: 'pending',
      archive,
      signature: null,
      contentHash: 'ab',
      pluginId: 'proposed-img',
      version: '1.0.0',
      reason: 'Please review this package.',
      createdAt: s.ctx.now().toISOString(),
    }).run()
    const approved = await approvePlugin(s.ctx, s.admin, id)
    expect(approved).toMatchObject({ status: 'enabled', pluginId: 'proposed-img' })
    expect(s.ctx.db.select().from(pluginProposals).where(eq(pluginProposals.id, id)).get()?.status).toBe('approved')
    expect(s.ctx.db.select().from(auditEvents).where(eq(auditEvents.action, 'plugin.approved')).all().length).toBeGreaterThan(0)
  })
})

describe('plugin scripts on the published page only', () => {
  it('copies a referenced script into the release and removes it when no page uses it', async () => {
    const s = setup()
    s.ctx.db.update(sites).set({ primaryDomain: 'example.org' }).where(eq(sites.id, s.ctx.siteId)).run()
    const root = mkdtempSync(join(tmpdir(), 'sb-plugin-scripts-'))
    temps.push(root)
    const writer = createFileReleaseWriter(root, { keep: 10 })
    const handlers = {
      publish: createPublishHandler(writer),
      send_email: { run: () => ({ skipped: true }) },
      purge_cache: { run: () => ({ skipped: true }) },
    }
    const doc = scriptDoc({ csp: { img: [], frame: [], script: ['https://cdn.example'], connect: [], font: [] } })
    const installed = await installPluginArchive(s.ctx, s.admin, packScript(doc), null, { trustScripts: true, confirmOrigins: true })
    if (installed.status !== 'enabled') throw new Error(installed.status)
    // Installing publishes the new section onto each page type. Those jobs have to finish before a Standard page can use it.
    while (await runJobsOnce(s.ctx, handlers)) {}
    const { page } = createPage(s.ctx, s.editor, { title: 'Widget', template: 'standard' })
    applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'add_block', block: { type: 'widget-note/Note', props: { heading: 'Hello' } } }])
    publishPage(s.ctx, s.admin, page.id)
    while (await runJobsOnce(s.ctx, handlers)) {}
    const releaseId = currentRelease(s.ctx)!.id
    const html = readFileSync(join(root, 'releases', releaseId, htmlPathFor(page.path)), 'utf8')
    expect(html).toContain('<script src="/plugins/widget-note/assets/widget.js" defer></script>')
    expect(html).toContain('https://cdn.example')
    expect(readFileSync(join(root, 'releases', releaseId, 'plugins', 'widget-note', 'assets', 'widget.js'), 'utf8')).toBe(WIDGET_JS)

    await uninstallPlugin(s.ctx, s.admin, installed.id)
    while (await runJobsOnce(s.ctx, handlers)) {}
    const nextId = currentRelease(s.ctx)!.id
    expect(nextId).not.toBe(releaseId)
    expect(existsSync(join(root, 'releases', nextId, 'plugins'))).toBe(false)
    expect(readFileSync(join(root, 'releases', nextId, htmlPathFor(page.path)), 'utf8')).not.toContain('/plugins/widget-note/')
  })

  it('strips plugin scripts from draft preview and share links', async () => {
    const doc = emptyPageDoc('Preview')
    doc.blocks = [{ id: 'b_note0001', type: 'widget-note/Note', v: 1, props: {} }]
    const runtime: PluginBlockRuntime = {
      storedType: 'widget-note/Note',
      pluginId: 'widget-note',
      css: '',
      head: [],
      csp: { img: [], frame: [], connect: [], font: [], script: ['https://cdn.example'] },
      scripts: ['/plugins/widget-note/assets/widget.js'],
      settings: {},
      computed: [],
      render: compileTemplate('<section>Hi</section>', { fields: [], computed: [] }),
    }
    const rendered = await renderPageHtml({
      doc,
      pageId: 'pg_preview01',
      versionId: 'ver_preview01',
      path: '/preview',
      site: {
        name: 'Preview',
        origin: 'https://example.org',
        titlePattern: '{page}',
        allowIndexing: false,
        defaultSocialImage: null,
        tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
        header: null,
        footer: null,
        banner: null,
        menus: {},
        pagesById: {},
        media: {},
        embeds: {},
        pluginBlocks: { 'widget-note/Note': runtime },
      },
    })
    expect(rendered.html).toContain('<script src="/plugins/widget-note/assets/widget.js" defer></script>')
    const preview = previewHtml(rendered.html, rendered.csp)
    expect(preview).not.toContain('/plugins/')
    expect(preview).not.toContain('https://cdn.example')
    expect(preview).toContain("script-src 'self'")
    const shared = shareHtml(rendered.html, rendered.csp, {
      secret: 'sekret',
      liveOrigin: 'https://example.org',
      pagePaths: new Map(),
      banner: { creatorFirstName: 'Sam', expiresAt: '2026-12-31T00:00:00.000Z', newerDraft: false, pages: [] },
    })
    expect(shared.html).not.toContain('/plugins/')
    expect(shared.html).not.toContain('widget.js')
  })
})

describe('plugin choices', () => {
  it('defaults on, keeps an explicit off, and keeps a sibling choices key', () => {
    const fresh = readSettings({})
    expect(fresh.choices).toBeUndefined()
    expect(readPluginChoices(fresh.choices).adminConfirmsOrigins).toBe(true)
    expect(readPluginChoices(readSettings({ choices: { plugins: { adminConfirmsOrigins: false } } }).choices).adminConfirmsOrigins).toBe(false)

    const current = readSettings({ choices: { plugins: { adminConfirmsOrigins: true }, theme: { accent: 'sea' } } })
    const next = mergeSettings(current, { choices: { plugins: { adminConfirmsOrigins: false } } })
    expect(next.choices?.plugins?.adminConfirmsOrigins).toBe(false)
    expect((next.choices as { theme?: { accent?: string } } | undefined)?.theme?.accent).toBe('sea')
  })

  it('fails a scripts entry that is not in the package', () => {
    const checked = checkPluginFiles({
      'plugin.json': JSON.stringify(scriptDoc()),
      'note.html': NOTE_HTML,
    })
    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.issues).toContainEqual({ path: 'scripts.0', message: 'This file is not in the archive.' })
  })
})
