// Plugin permissions (Spencer, 2 Dec 2026 08:48 BKK): editor and up change a plugin's settings and CSS (the same tier
// as page types). Approver and up install, remove or update plugin code. One can(), the same for the GUI and tokens.
// The operator-only gates stay: a plugin that loads external addresses waits for an owner.
import { readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { newId } from '../shared/ids'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { writeTarGz } from '../shared/plugins/archive'
import { parseManifest } from '../shared/plugins/manifest'
import { can, ROLES, type Role } from '../shared/roles'
import { pluginProposals, plugins, pluginSettings } from '../server/db/schema'
import { createAgentToken } from '../server/services/agent/tokens'
import { installPluginArchive } from '../server/services/plugins/install'
import {
  approvePlugin,
  disablePlugin,
  enablePlugin,
  listPlugins,
  rejectPluginProposal,
  removePluginData,
  savePluginCss,
  savePluginSettings,
  uninstallPlugin,
} from '../server/services/plugins/lifecycle'
import { clearPluginRuntimes } from '../server/services/plugins/runtime'
import { setBlockRegistry } from '../server/utils/state'
import { pluginActions } from '../app/utils/plugin-actions'
import { setup } from './helpers'
import { code } from './agent-helpers'

afterEach(() => {
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
})

function manifest(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    version: '1.0.0',
    sitebuilder: '>=0.1.0 <0.2.0',
    permissions: ['blocks', 'settings'],
    csp: { img: [] as string[], frame: [] as string[], script: [] as string[], connect: [] as string[], font: [] as string[] },
    settings: { type: 'object', fields: { tone: { type: 'string', max: 20, default: 'calm' } } },
    blocks: [{ type: 'Note', v: 1, label: 'Note', category: 'Text', props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } }, template: 'note.html', example: { heading: 'Hello' } }],
    ...over,
  }
}

function pack(doc: unknown) {
  return writeTarGz([
    { path: 'plugin.json', bytes: Buffer.from(JSON.stringify(doc)) },
    { path: 'note.html', bytes: Buffer.from('<section class="note">{{heading}} {{tone}}</section>') },
  ])
}

const who = (role: Role) => ({ role, isOperator: false })

describe('the plugin role table', () => {
  it.each([
    ['publisher', { configure: false, install: false }],
    ['editor', { configure: true, install: false }],
    ['approver', { configure: true, install: true }],
    ['admin', { configure: true, install: true }],
  ] as const)('%s', (role, want) => {
    expect({ configure: can(who(role), 'plugin.configure'), install: can(who(role), 'plugin.install') }).toEqual(want)
    expect(pluginActions(who(role))).toEqual(want)
  })

  it('plugin settings and CSS sit with page types; install sits with site parts and brand', () => {
    for (const role of ROLES) {
      expect(can(who(role), 'plugin.configure'), role).toBe(can(who(role), 'template.edit'))
      expect(can(who(role), 'plugin.install'), role).toBe(can(who(role), 'sitePart.edit'))
    }
  })
})

describe('services follow the table', () => {
  it('an editor saves settings and CSS; a publisher cannot', async () => {
    const s = setup()
    const row = await installPluginArchive(s.ctx, s.approver, pack(manifest('role-note')), null)
    expect(row.status).toBe('enabled')
    await savePluginSettings(s.ctx, s.editor, row.id, { tone: 'warm' })
    await savePluginCss(s.ctx, s.editor, row.id, '.note { color: #123456; }')
    const saved = s.ctx.db.select().from(pluginSettings).where(eq(pluginSettings.pluginId, 'role-note')).get()
    expect(saved).toMatchObject({ doc: { tone: 'warm' }, css: '.note { color: #123456; }' })
    const listed = listPlugins(s.ctx, s.editor)
    expect(listed.plugins[0]).toMatchObject({ pluginId: 'role-note', css: '.note { color: #123456; }' })
    expect(await code(() => savePluginSettings(s.ctx, s.publisher, row.id, { tone: 'x' }))).toBe('forbidden')
    expect(await code(() => savePluginCss(s.ctx, s.publisher, row.id, 'a { color: red; }'))).toBe('forbidden')
    expect(await code(() => listPlugins(s.ctx, s.publisher))).toBe('forbidden')
  })

  it('plugin CSS is checked like any custom CSS, and blank clears it', async () => {
    const s = setup()
    const row = await installPluginArchive(s.ctx, s.admin, pack(manifest('css-note')), null)
    expect(await code(() => savePluginCss(s.ctx, s.editor, row.id, 'a { background: url(javascript:alert(1)); }'))).toBe('validation_failed')
    expect(await code(() => savePluginCss(s.ctx, s.editor, row.id, '</style><script>alert(1)</script>'))).toBe('validation_failed')
    await savePluginCss(s.ctx, s.editor, row.id, '.note { color: #123456; }')
    await savePluginCss(s.ctx, s.editor, row.id, '   ')
    expect(s.ctx.db.select().from(pluginSettings).where(eq(pluginSettings.pluginId, 'css-note')).get()?.css ?? null).toBeNull()
  })

  it('an editor cannot install, approve, reject, turn on or off, uninstall or remove data; an approver can', async () => {
    const s = setup()
    expect(await code(() => installPluginArchive(s.ctx, s.editor, pack(manifest('ed-note')), null))).toBe('forbidden')
    const row = await installPluginArchive(s.ctx, s.approver, pack(manifest('ap-note')), null)
    expect(await code(() => disablePlugin(s.ctx, s.editor, row.id))).toBe('forbidden')
    await disablePlugin(s.ctx, s.approver, row.id)
    expect(await code(() => enablePlugin(s.ctx, s.editor, row.id))).toBe('forbidden')
    await enablePlugin(s.ctx, s.approver, row.id)
    await savePluginSettings(s.ctx, s.editor, row.id, { tone: 'warm' })
    expect(await code(() => uninstallPlugin(s.ctx, s.editor, row.id))).toBe('forbidden')
    await uninstallPlugin(s.ctx, s.approver, row.id)
    expect(await code(() => removePluginData(s.ctx, s.editor, 'ap-note', 'remove plugin data'))).toBe('forbidden')
    removePluginData(s.ctx, s.approver, 'ap-note', 'remove plugin data')

    const id = newId('pluginProposal', s.ctx.now().getTime())
    const { token } = createAgentToken(s.ctx, s.admin, { name: 'Night editor', access: 'draft' })
    s.ctx.db.insert(pluginProposals).values({ id, siteId: s.ctx.siteId, tokenId: token.id, agentLabel: 'Night editor', status: 'pending', archive: pack(manifest('prop-note')), signature: null, contentHash: 'x', pluginId: 'prop-note', version: '1.0.0', reason: 'Please.', createdAt: s.ctx.now().toISOString() }).run()
    expect(listPlugins(s.ctx, s.editor).proposals).toEqual([])
    expect(listPlugins(s.ctx, s.approver).proposals.map((p) => p.id)).toEqual([id])
    expect(await code(() => approvePlugin(s.ctx, s.editor, id))).toBe('forbidden')
    expect(await code(() => rejectPluginProposal(s.ctx, s.editor, id))).toBe('forbidden')
    expect(await approvePlugin(s.ctx, s.approver, id)).toMatchObject({ status: 'enabled', pluginId: 'prop-note' })
  })

  it('a plugin that loads external addresses still waits for an owner (operator), even for an admin', async () => {
    const s = setup()
    const row = await installPluginArchive(s.ctx, s.approver, pack(manifest('img-note', { csp: { img: ['https://images.example'], frame: [], script: [], connect: [], font: [] } })), null)
    expect(row.status).toBe('needs_owner')
    expect(await code(() => approvePlugin(s.ctx, s.admin, row.id))).toBe('forbidden')
    expect(s.ctx.db.select().from(plugins).where(eq(plugins.pluginId, 'img-note')).get()?.status).toBe('pending_owner')
  })
})

describe('the GUI uses the same table', () => {
  it('Settings shows Plugins to editors; install controls only to approvers and up', () => {
    // settings-areas.ts imports a .vue type, so it is read as text here.
    expect(readFileSync(new URL('../app/utils/settings-areas.ts', import.meta.url), 'utf8')).toMatch(/to: '\/settings\/plugins'[^}]*need: 'plugin\.configure'/)
    const page = readFileSync(new URL('../app/pages/settings/plugins/index.vue', import.meta.url), 'utf8')
    expect(page).toContain('pluginActions(')
    expect(page).toContain('data-testid="plugin-css"')
    expect(page).toMatch(/v-if="actions\.install"/)
    const shell = readFileSync(new URL('../app/components/builder/AppShell.vue', import.meta.url), 'utf8')
    expect(shell).toContain('SETTINGS_AREAS.some(')
    for (const route of ['index.post.ts', 'repository/install.post.ts', '[id]/enable.post.ts', '[id]/disable.post.ts', '[id]/index.delete.ts', '[id]/reject.post.ts', '[id]/remove-data.post.ts']) {
      const src = readFileSync(new URL(`../server/api/v1/plugins/${route}`, import.meta.url), 'utf8')
      expect(src, route).toContain("'plugin.install'")
    }
    for (const route of ['index.get.ts', '[id]/settings.put.ts', '[id]/css.put.ts']) {
      const src = readFileSync(new URL(`../server/api/v1/plugins/${route}`, import.meta.url), 'utf8')
      expect(src, route).toContain("'plugin.configure'")
    }
  })
})

describe('manifest agent fields are deprecated and ignored', () => {
  it('still parses the official plugins and an old manifest with writable and agentNever', () => {
    for (const id of ['gift-tiers', 'match-thermometer']) {
      const raw = JSON.parse(readFileSync(new URL(`../plugins/official/${id}/plugin.json`, import.meta.url), 'utf8'))
      expect(raw.blocks.length).toBeGreaterThan(0)
    }
    const old = manifest('old-note', { blocks: [{ type: 'Note', v: 1, label: 'Note', category: 'Text', props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } }, template: 'note.html', example: { heading: 'Hello' }, agent: { writable: false, describe: 'Old.' }, agentNever: ['heading'] }] })
    const parsed = parseManifest(old, new Map([['note.html', Buffer.from('<section>{{heading}}</section>')]]))
    expect(parsed.ok).toBe(true)
  })

  it('the gateway has no plugin closure left', () => {
    const src = readFileSync(new URL('../server/services/agent/gateway.ts', import.meta.url), 'utf8')
    for (const gone of ['closedToAgents', 'extraNeverKeys', 'pluginClosed', 'agentNever', 'writable', 'not_for_agents']) expect(src, gone).not.toContain(gone)
  })
})
