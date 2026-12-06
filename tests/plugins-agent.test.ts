// Agent plugin proposals and writable plugin blocks. A proposal is not an install.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { writeTarGz } from '../shared/plugins/archive'
import { agentCalls, auditEvents, notifications, pluginProposals, plugins } from '../server/db/schema'
import { toolList } from '../server/services/agent/mcp'
import { callOperation } from '../server/services/agent/operations'
import { authenticateAgent } from '../server/services/agent/tokens'
import { AppError } from '../server/services/errors'
import { applyPageOps, readDoc, requirePage } from '../server/services/pages'
import { installPluginArchive } from '../server/services/plugins/install'
import { disablePlugin } from '../server/services/plugins/lifecycle'
import { clearPluginRuntimes } from '../server/services/plugins/runtime'
import { editTemplate, getTemplate, getTemplateRules, listTemplates } from '../server/services/templates'
import { setBlockRegistry } from '../server/utils/state'
import { PASSWORD_FOR_TESTS, PUBLISH_ALL, addToken, code, drain, world, type World } from './agent-helpers'
import { publishTemplate } from '../server/services/publish-now'

afterEach(() => {
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
})

const REASON = 'The owner asked for a short note section.'
const MARKER = 'Marker sentence for the note block only.'
const FILE_MARKER = 'PACKAGE-MARKER-9'

const call = (w: World, name: string, input: Record<string, unknown>, agent = w.agent) => callOperation(w.ctx, agent, name, input) as any

async function raised(fn: () => unknown): Promise<AppError> {
  try {
    await fn()
  } catch (error) {
    if (error instanceof AppError) return error
    throw error
  }
  throw new Error('expected an error')
}

function noteBlock(over: Record<string, unknown> = {}) {
  return {
    type: 'Note',
    v: 1,
    label: 'Note',
    category: 'Text',
    props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } },
    template: 'note.html',
    example: { heading: 'Hello' },
    ...over,
  }
}

function manifest(id: string, blocks: unknown[]) {
  return {
    id,
    name: id,
    version: '1.0.0',
    sitebuilder: '>=0.1.0 <0.3.0',
    permissions: ['blocks'],
    csp: { img: [] as string[], frame: [] as string[], script: [] as string[], connect: [] as string[], font: [] as string[] },
    blocks,
  }
}

function textFiles(doc: ReturnType<typeof manifest>, html = `<section>${FILE_MARKER}</section>`) {
  const files: Record<string, string> = { 'plugin.json': JSON.stringify(doc) }
  for (const block of doc.blocks as { template: string }[]) files[block.template] = html
  return files
}

function pack(doc: ReturnType<typeof manifest>, html = '<section>Hello</section>') {
  const files = [{ path: 'plugin.json', bytes: Buffer.from(JSON.stringify(doc)) }]
  const seen = new Set<string>()
  for (const block of doc.blocks as { template: string }[]) {
    if (seen.has(block.template)) continue
    seen.add(block.template)
    files.push({ path: block.template, bytes: Buffer.from(html) })
  }
  return writeTarGz(files)
}

function kit() {
  return manifest('agent-kit', [
    noteBlock({
      props: {
        type: 'object',
        fields: {
          heading: { type: 'string', max: 80, required: true },
          accountRef: { type: 'string', max: 40 },
        },
      },
      agent: { writable: true, describe: MARKER },
      agentNever: ['accountRef'],
    }),
    {
      type: 'Gift',
      v: 1,
      label: 'Gift',
      category: 'Text',
      props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true } } },
      template: 'gift.html',
      example: { heading: 'Hello' },
      agent: { writable: true, describe: 'A gift total for this plugin only.' },
      money: true,
    },
  ])
}

function closedDoc() {
  return manifest('closed-note', [
    {
      type: 'Note',
      v: 1,
      label: 'Note',
      category: 'Text',
      props: {
        type: 'object',
        fields: {
          heading: { type: 'string', max: 80, required: true },
          cta: { type: 'link', required: true },
        },
      },
      template: 'note.html',
      example: { heading: 'Closedzebra', cta: { label: 'Go', href: 'https://closed.example/go' } },
      agent: { writable: false, describe: 'Closed to agents.' },
    },
  ])
}

async function allow(w: World, types: string[]) {
  const row = listTemplates(w.ctx).find((t) => t.key === 'standard')
  if (!row) throw new Error('missing standard template')
  const current = getTemplate(w.ctx, row.id)
  const extra = types.filter((type) => !current.doc.allowedBlocks.includes(type))
  // Installing a plugin now allows its sections on every page type; this only tops up anything missing.
  if (extra.length) {
    editTemplate(w.ctx, w.admin, row.id, current.revision, { ...current.doc, allowedBlocks: [...current.doc.allowedBlocks, ...extra] })
    publishTemplate(w.ctx, w.admin, row.id)
  }
  await drain(w)
  const rules = getTemplateRules(w.ctx, 'standard')
  for (const type of types) expect(rules?.allowedBlocks, type).toContain(type)
}

function draftDoc(w: World) {
  const page = requirePage(w.ctx, w.pageId)
  if (!page.draftVersionId) throw new Error('missing draft')
  return readDoc(w.ctx, page.draftVersionId)
}

function addHuman(w: World, type: string, props: Record<string, unknown>) {
  const page = requirePage(w.ctx, w.pageId)
  applyPageOps(w.ctx, w.editor, page.id, page.draftRevision, [{ op: 'add_block', block: { type, props } }])
}


describe('install_plugin', () => {
  it('installs the plugin as the owner, marked self-installed, and audits the token', async () => {
    const w = await world()
    const r = await call(w, 'install_plugin', { files: textFiles(manifest('agent-note', [noteBlock()])), reason: REASON })
    expect(r).toMatchObject({ pluginId: 'agent-note', version: '1.0.0' })
    expect(JSON.stringify(r)).not.toContain(FILE_MARKER)
    const rows = w.ctx.db.select().from(plugins).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ pluginId: 'agent-note', version: '1.0.0' })
    expect(w.ctx.db.select().from(pluginProposals).all()).toHaveLength(0)
    const audit = w.ctx.db.select().from(auditEvents).all().filter((e) => e.action.startsWith('plugin.') && e.actorType === 'agent')
    expect(audit.length).toBeGreaterThan(0)
    expect(audit[0]).toMatchObject({ actorId: w.admin.id })
    expect(audit[0]?.details).toMatchObject({ agent: { tokenId: w.tokenId, tokenName: 'Claude at 3am' } })
    expect(w.ctx.db.select().from(auditEvents).all().find((e) => e.action === 'agent.tool' && (e.details as any).tool === 'install_plugin')).toBeTruthy()
  })

  it('removes it again with remove_plugin', async () => {
    const w = await world()
    await call(w, 'install_plugin', { files: textFiles(manifest('agent-note', [noteBlock()])), reason: REASON })
    await call(w, 'remove_plugin', { plugin_id: 'agent-note', reason: REASON })
    expect(w.ctx.db.select().from(plugins).all()).toHaveLength(0)
  })

  it('is refused by an unscoped deny of every action, and installs nothing', async () => {
    const w = await world([{ label: 'Nothing', actions: '*', result: 'deny' }])
    const err = await raised(() => call(w, 'install_plugin', { files: textFiles(manifest('denied-note', [noteBlock()])), reason: REASON }))
    expect(err.code).toBe('rule_denied')
    expect(err.message).toContain('Nothing')
    expect(w.ctx.db.select().from(plugins).all()).toHaveLength(0)
  })

  it('is refused by a manage_plugins deny, and a rule limited to one page does not apply', async () => {
    const closed = await world([{ label: 'No plugins', actions: ['manage_plugins'], result: 'deny' }])
    expect((await raised(() => call(closed, 'install_plugin', { files: textFiles(manifest('a-note', [noteBlock()])), reason: REASON }))).code).toBe('rule_denied')
    const w = await world([{ label: 'Not the events page', actions: '*', targets: { pagePaths: ['/events'] }, result: 'deny' }])
    const r = await call(w, 'install_plugin', { files: textFiles(manifest('scoped-note', [noteBlock()])), reason: REASON })
    expect(r.pluginId).toBe('scoped-note')
    expect(w.ctx.db.select().from(plugins).all()).toHaveLength(1)
  })

  it('refuses a file that is not text, and a read-only token, and installs nothing', async () => {
    const w = await world()
    const bad = await raised(() => call(w, 'install_plugin', { files: { 'plugin.json': '{}', 'logo.png': 'not-a-picture' }, reason: REASON }))
    expect(bad.code).toBe('validation_failed')
    const ro = addToken(w, { name: 'Reader', access: 'read' })
    const err = await raised(() => call(w, 'install_plugin', { files: textFiles(manifest('agent-note', [noteBlock()])), reason: REASON }, ro.agent))
    expect(err.code).toBe('forbidden')
    expect(w.ctx.db.select().from(plugins).all()).toHaveLength(0)
  })

  it('has no propose_plugin tool any more', async () => {
    const w = await world()
    expect((await raised(() => call(w, 'propose_plugin', { files: {}, reason: REASON }))).code).toBe('not_found')
  })
})

describe('plugin blocks and the agent', () => {
  it('drafts a writable block, treats a money block like any other, and keeps describe off the tool list', async () => {
    const w = await world(PUBLISH_ALL)
    await installPluginArchive(w.ctx, w.admin, pack(kit()), null)
    await allow(w, ['agent-kit/Note', 'agent-kit/Gift'])

    const comps = call(w, 'list_components', {}).components
    const note = comps.find((c: { type: string }) => c.type === 'agent-kit/Note')
    const gift = comps.find((c: { type: string }) => c.type === 'agent-kit/Gift')
    expect(note).toMatchObject({ purpose: MARKER, trust: 'Self-installed' })
    expect(note.plugin_author_hint).toMatch(/leaving these props to a person: accountRef/)
    expect(note.plugin_author_hint).toMatch(/not enforced/i)
    expect(JSON.stringify(note.props_schema)).toContain('accountRef')
    expect(JSON.stringify(note.props_schema)).toContain('heading')
    expect(gift).toMatchObject({ trust: 'Self-installed' })
    expect(gift.plugin_author_hint).toBeUndefined()
    expect(comps.find((c: { type: string }) => c.type === 'Hero').trust).toBeUndefined()
    expect(JSON.stringify(toolList())).not.toContain(MARKER)

    // The author's suggestion to leave accountRef to a person is a hint, not a refusal: the owner may set it, so the agent may.
    const withRef = call(w, 'add_component', { path: '/events', type: 'agent-kit/Note', props: { heading: 'Hello', accountRef: 'acct-1' }, reason: REASON })
    expect(withRef.change.status).toBe('open')
    call(w, 'discard_change', { change_id: withRef.change.id })

    const hero = draftDoc(w).blocks.find((b) => b.type === 'Hero')
    if (!hero) throw new Error('missing hero')
    const edited = call(w, 'edit_component', { page_id: w.pageId, block_id: hero.id, props: { heading: 'Winter fair' }, reason: REASON })
    expect(draftDoc(w).blocks.find((b) => b.id === hero.id)?.props).toMatchObject({ heading: 'Winter fair' })
    expect(await code(() => call(w, 'edit_component', { page_id: w.pageId, block_id: hero.id, props: { accountRef: 'acct-1' }, reason: REASON }))).toBe('validation_failed')
    call(w, 'discard_change', { change_id: edited.change.id })

    const agent = authenticateAgent(w.ctx, w.secret, null)
    const plain = call(w, 'add_component', { path: '/events', type: 'agent-kit/Note', props: { heading: 'Hello' }, reason: REASON }, agent)
    expect(plain.if_you_publish.outcome, JSON.stringify(plain.if_you_publish)).toBe('goes_live')
    expect(plain.if_you_publish.reasons.join(' ')).not.toMatch(/money section/)
    call(w, 'discard_change', { change_id: plain.change.id }, agent)
    const money = call(w, 'add_component', { path: '/events', type: 'agent-kit/Gift', props: { heading: 'Hello' }, reason: REASON }, agent)
    expect(money.if_you_publish.outcome).toBe('goes_live')
    expect(money.if_you_publish.reasons.join(' ')).not.toMatch(/money section/)
  })

  it('treats a block its author marked "not for agents" as a hint only: the agent has its owner\'s access', async () => {
    const w = await world(PUBLISH_ALL)
    await installPluginArchive(w.ctx, w.admin, pack(closedDoc()), null)
    await allow(w, ['closed-note/Note'])
    const listed = call(w, 'list_components', {}).components.find((c: { type: string }) => c.type === 'closed-note/Note')
    expect(listed).toMatchObject({ trust: 'Self-installed' })
    expect(listed.plugin_author_hint).toContain('not meant for agents')
    expect(listed.plugin_author_hint).toMatch(/not enforced/i)

    addHuman(w, 'closed-note/Note', { heading: 'Closedzebra', cta: { label: 'Go', href: 'https://closed.example/go' } })
    const closed = draftDoc(w).blocks.find((b) => b.type === 'closed-note/Note')
    if (!closed) throw new Error('missing plugin block')
    const page = call(w, 'get_page', { path: '/events' }).page
    expect(JSON.stringify(call(w, 'get_page', { path: '/events' }))).toContain('not meant for agents')
    expect(page).toBeTruthy()

    const added = call(w, 'add_component', { path: '/events', type: 'closed-note/Note', props: { heading: 'Added', cta: { label: 'Go', href: 'https://closed.example/go' } }, reason: REASON })
    expect(added.change.status).toBe('open')
    const edited = call(w, 'edit_component', { page_id: w.pageId, block_id: closed.id, props: { heading: 'Changed' }, change_id: added.change.id, reason: REASON })
    expect(edited.change.id).toBe(added.change.id)
    expect(draftDoc(w).blocks.find((b) => b.id === closed.id)?.props).toMatchObject({ heading: 'Changed' })
    call(w, 'remove_component', { page_id: w.pageId, block_id: closed.id, change_id: added.change.id, reason: REASON })
    expect(draftDoc(w).blocks.some((b) => b.id === closed.id)).toBe(false)
  })
})
