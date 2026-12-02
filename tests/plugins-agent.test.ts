// Agent plugin proposals and plugin blocks. A token is its owner (Spencer, 2 Dec 2026 08:48 BKK): an editor's token
// proposes and an approver installs; an approver's (or admin's) token installs as its owner could in the GUI. The
// manifest's agent.writable and agentNever are deprecated and ignored: plugin blocks follow the owner's role.
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { writeTarGz } from '../shared/plugins/archive'
import { agentCalls, auditEvents, notifications, pluginProposals, plugins } from '../server/db/schema'
import { toolList } from '../server/services/agent/mcp'
import { callOperation } from '../server/services/agent/operations'
import { AppError } from '../server/services/errors'
import { applyPageOps, readDoc, requirePage } from '../server/services/pages'
import { installPluginArchive } from '../server/services/plugins/install'
import { disablePlugin } from '../server/services/plugins/lifecycle'
import { clearPluginRuntimes } from '../server/services/plugins/runtime'
import { publishTemplate } from '../server/services/publish-now'
import { editTemplate, getTemplate, getTemplateRules, listTemplates } from '../server/services/templates'
import { setBlockRegistry } from '../server/utils/state'
import { addToken, code, drain, world, type World } from './agent-helpers'

afterEach(() => {
  setBlockRegistry(createDefaultRegistry())
  clearPluginRuntimes()
})

const REASON = 'The owner asked for a short note section.'
const MARKER = 'Marker sentence for the note block only.'
const TEXT_ONLY = 'Upload this plugin from Settings, Plugins. The agent tool accepts text files only.'
const NEXT_STEPS = 'Nothing is installed until a person approves it on Settings, Plugins.'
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
    sitebuilder: '>=0.1.0 <0.2.0',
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
  if (!extra.length) return
  editTemplate(w.ctx, w.admin, row.id, current.revision, { ...current.doc, allowedBlocks: [...current.doc.allowedBlocks, ...extra] })
  publishTemplate(w.ctx, w.admin, row.id)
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


describe('propose_plugin', () => {
  it("stores a pending proposal from an editor's token and does not install", async () => {
    const w = await world()
    const ed = addToken(w, { name: 'Claude at 3am', access: 'draft', ownerUserId: w.editor.id })
    const notes = w.ctx.db.select().from(notifications).all().length
    const doc = manifest('agent-note', [noteBlock()])
    const r = await call(w, 'propose_plugin', { files: textFiles(doc), reason: REASON }, ed.agent)
    expect(r).toMatchObject({ status: 'pending', plugin_id: 'agent-note', version: '1.0.0', trust: 'Self-installed', next_steps: NEXT_STEPS })
    expect(r.proposal_id).toMatch(/^prp_/)
    expect(JSON.stringify(r)).not.toContain(FILE_MARKER)
    expect(w.ctx.db.select().from(plugins).all()).toHaveLength(0)
    const row = w.ctx.db.select().from(pluginProposals).all()
    expect(row).toHaveLength(1)
    expect(row[0]).toMatchObject({ id: r.proposal_id, status: 'pending', pluginId: 'agent-note', version: '1.0.0', tokenId: ed.id, signature: null, reason: REASON })
    expect(row[0]?.archive.length).toBeGreaterThan(0)
    const audit = w.ctx.db.select().from(auditEvents).where(eq(auditEvents.action, 'plugin.proposal_created')).all()
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actorType: 'agent', actorId: w.editor.id, targetType: 'plugin_proposal', targetId: r.proposal_id })
    expect(audit[0]?.details).toMatchObject({
      tokenId: ed.id,
      proposalId: r.proposal_id,
      pluginId: 'agent-note',
      version: '1.0.0',
      reason: REASON,
      agent: { tokenId: ed.id, tokenName: 'Claude at 3am' },
    })
    expect(w.ctx.db.select().from(notifications).all()).toHaveLength(notes)
  })

  // Installing plugin code is an approver action (Spencer, 2 Dec 2026 08:48). An approver uploads a package in the
  // GUI and it installs, so an approver's (or admin's) token installs it too: the same can(), no second person.
  it.each(['approver', 'admin'] as const)("installs at once for a token whose owner is an %s, as the GUI upload does", async (role) => {
    const w = await world()
    const tok = addToken(w, { name: `${role} assistant`, access: 'draft', ownerUserId: w[role].id })
    const r = await call(w, 'propose_plugin', { files: textFiles(manifest('allow-note', [noteBlock()])), reason: REASON }, tok.agent)
    expect(r).toMatchObject({ status: 'enabled', plugin_id: 'allow-note', version: '1.0.0', trust: 'Self-installed' })
    expect(w.ctx.registry.has('allow-note/Note')).toBe(true)
    expect(w.ctx.db.select().from(plugins).all()).toHaveLength(1)
    expect(w.ctx.db.select().from(pluginProposals).all()).toHaveLength(0)
  })

  it("an approver's token installs or rejects an editor's pending proposal; an editor's token cannot", async () => {
    const w = await world()
    const ed = addToken(w, { name: 'Editor assistant', access: 'draft', ownerUserId: w.editor.id })
    const ap = addToken(w, { name: 'Approver assistant', access: 'draft', ownerUserId: w.approver.id })
    const one = await call(w, 'propose_plugin', { files: textFiles(manifest('one-note', [noteBlock()])), reason: REASON }, ed.agent)
    const two = await call(w, 'propose_plugin', { files: textFiles(manifest('two-note', [noteBlock()])), reason: REASON }, ed.agent)
    expect(one.status).toBe('pending')
    expect(one.next_steps).toBe(NEXT_STEPS)
    expect(await code(() => call(w, 'decide_plugin_proposal', { proposal_id: one.proposal_id, decision: 'install', reason: REASON }, ed.agent))).toBe('forbidden')
    expect((await call(w, 'list_plugins', {}, ed.agent)).proposals).toEqual([])
    expect((await call(w, 'list_plugins', {}, ap.agent)).proposals.map((p: { proposal_id: string }) => p.proposal_id).sort()).toEqual([one.proposal_id, two.proposal_id].sort())
    expect(await call(w, 'decide_plugin_proposal', { proposal_id: one.proposal_id, decision: 'install', reason: REASON }, ap.agent)).toMatchObject({ status: 'enabled', plugin_id: 'one-note' })
    expect(await call(w, 'decide_plugin_proposal', { proposal_id: two.proposal_id, decision: 'reject', reason: REASON }, ap.agent)).toMatchObject({ status: 'rejected', plugin_id: 'two-note' })
    expect(w.ctx.registry.has('one-note/Note')).toBe(true)
    expect(w.ctx.registry.has('two-note/Note')).toBe(false)
  })

  it('refuses a file that is not text, and a second pending proposal for the same plugin', async () => {
    const w = await world()
    const ed = addToken(w, { name: 'Editor assistant', access: 'draft', ownerUserId: w.editor.id })
    const bad = await raised(() => call(w, 'propose_plugin', { files: { 'plugin.json': '{}', 'logo.png': 'not-a-picture' }, reason: REASON }, ed.agent))
    expect(bad.code).toBe('validation_failed')
    expect(bad.message).toBe(TEXT_ONLY)
    expect(w.ctx.db.select().from(pluginProposals).all()).toHaveLength(0)
    const files = textFiles(manifest('agent-note', [noteBlock()]))
    const first = await call(w, 'propose_plugin', { files, reason: REASON }, ed.agent)
    const again = await raised(() => call(w, 'propose_plugin', { files, reason: REASON }, ed.agent))
    expect(again.code).toBe('conflict')
    expect(again.message).toContain('A proposal for this plugin is already waiting')
    const rows = w.ctx.db.select().from(pluginProposals).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe(first.proposal_id)
    expect(rows[0]?.status).toBe('pending')
  })

  it('refuses a read-only token and stores nothing', async () => {
    const w = await world()
    const ro = addToken(w, { name: 'Reader', access: 'read' })
    const err = await raised(() => call(w, 'propose_plugin', { files: textFiles(manifest('agent-note', [noteBlock()])), reason: REASON }, ro.agent))
    expect(err.code).toBe('forbidden')
    expect(w.ctx.db.select().from(pluginProposals).all()).toHaveLength(0)
  })
})

describe('plugin blocks and the agent', () => {
  it('a token sets any prop its owner could (agentNever is ignored), warns about money only for a money block, and keeps describe off the tool list', async () => {
    const w = await world()
    await installPluginArchive(w.ctx, w.admin, pack(kit()), null)
    await allow(w, ['agent-kit/Note', 'agent-kit/Gift'])

    const comps = call(w, 'list_components', {}).components
    const note = comps.find((c: { type: string }) => c.type === 'agent-kit/Note')
    const gift = comps.find((c: { type: string }) => c.type === 'agent-kit/Gift')
    expect(note).toMatchObject({ purpose: MARKER, trust: 'Self-installed', agent_access: 'ok' })
    expect(JSON.stringify(note.props_schema)).toContain('accountRef')
    expect(gift).toMatchObject({ agent_access: 'money_warning', trust: 'Self-installed' })
    expect(comps.find((c: { type: string }) => c.type === 'Hero').trust).toBeUndefined()
    expect(JSON.stringify(toolList())).not.toContain(MARKER)

    const withRef = call(w, 'add_component', { path: '/events', type: 'agent-kit/Note', props: { heading: 'Hello', accountRef: 'acct-1' }, reason: REASON })
    expect(draftDoc(w).blocks.find((b) => b.type === 'agent-kit/Note')?.props).toMatchObject({ accountRef: 'acct-1' })
    expect((withRef.if_you_publish.warnings ?? []).join(' ')).not.toMatch(/money section/)
    call(w, 'discard_change', { change_id: withRef.change.id })

    const money = call(w, 'add_component', { path: '/events', type: 'agent-kit/Gift', props: { heading: 'Hello' }, reason: REASON })
    expect(money.if_you_publish.outcome).toBe('goes_live_after_confirm')
    expect(money.if_you_publish.warnings.join(' ')).toMatch(/money section/)
    expect(await code(() => call(w, 'publish_change', { change_id: money.change.id }))).toBe('confirmation_required')
  })

  it("a block whose manifest says writable: false is edited by a token exactly as its owner could in the builder", async () => {
    const w = await world()
    await installPluginArchive(w.ctx, w.admin, pack(closedDoc()), null)
    await allow(w, ['closed-note/Note'])
    const listed = call(w, 'list_components', {}).components.find((c: { type: string }) => c.type === 'closed-note/Note')
    expect(listed).toMatchObject({ agent_access: 'ok', trust: 'Self-installed' })

    addHuman(w, 'closed-note/Note', { heading: 'Closedzebra', cta: { label: 'Go', href: 'https://closed.example/go' } })
    const block = draftDoc(w).blocks.find((b) => b.type === 'closed-note/Note')
    if (!block) throw new Error('missing plugin block')
    const r = call(w, 'edit_component', { page_id: w.pageId, block_id: block.id, props: { heading: 'Openzebra' }, reason: REASON })
    call(w, 'set_block_css', { page_id: w.pageId, block_id: block.id, css: 'a { color: inherit; }', change_id: r.change.id, reason: REASON })
    call(w, 'move_component', { page_id: w.pageId, block_id: block.id, to_index: 0, change_id: r.change.id, reason: REASON })
    call(w, 'replace_link', { url: 'https://closed.example/go', new_url: 'https://closed.example/next', path: '/events', change_id: r.change.id, reason: REASON })
    const after = draftDoc(w).blocks[0]!
    expect(after).toMatchObject({ id: block.id, props: { heading: 'Openzebra', cta: { href: 'https://closed.example/next' } }, css: 'a { color: inherit; }' })
    call(w, 'remove_component', { page_id: w.pageId, block_id: block.id, change_id: r.change.id, reason: REASON })
    expect(draftDoc(w).blocks.some((b) => b.id === block.id)).toBe(false)
    expect(w.ctx.db.select().from(agentCalls).all().filter((c) => c.kind === 'violation')).toHaveLength(0)
    expect(call(w, 'list_page_types', {}).page_types.every((t: { agent_can_create: boolean }) => t.agent_can_create)).toBe(true)
  })

  it("a block whose plugin is off gets the builder's answer, not an agent-only one", async () => {
    const w = await world()
    const shelf = await installPluginArchive(w.ctx, w.admin, pack(manifest('shelf-note', [noteBlock()])), null)
    await allow(w, ['shelf-note/Note'])
    addHuman(w, 'shelf-note/Note', { heading: 'Stay' })
    const block = draftDoc(w).blocks.find((b) => b.type === 'shelf-note/Note')
    if (!block) throw new Error('missing plugin block')
    await disablePlugin(w.ctx, w.admin, shelf.id)
    expect(call(w, 'list_components', {}).components.some((c: { type: string }) => c.type === 'shelf-note/Note')).toBe(false)
    const page = requirePage(w.ctx, w.pageId)
    const builderAdd = await code(() => applyPageOps(w.ctx, w.admin, page.id, page.draftRevision, [{ op: 'add_block', block: { type: 'shelf-note/Note', props: { heading: 'Nope' } } }]))
    const agentAdd = await code(() => call(w, 'add_component', { path: '/events', type: 'shelf-note/Note', props: { heading: 'Nope' }, reason: REASON }))
    expect(agentAdd).toBe(builderAdd)
    expect(agentAdd).not.toBe('forbidden')
  })
})
