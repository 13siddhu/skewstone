// Tool groups on the MCP door: content tools are listed by default; the rest load on request and are always callable.
import { describe, expect, it } from 'vitest'
import { handleRpc, toolGroup, toolList, type RpcRequest } from '../server/services/agent/mcp'
import { ADMIN_OPERATIONS } from '../server/services/agent/admin-operations'
import { OPERATIONS } from '../server/services/agent/operations'
import { DEFAULT_TOOL_GROUPS, TOOL_GROUPS, parseToolGroups } from '../shared/agent/toolsets'
import { addToken, world } from './agent-helpers'

const rpc = (method: string, params?: Record<string, unknown>): RpcRequest => ({ jsonrpc: '2.0', id: 1, method, params })
const names = (tools: { name: string }[]) => tools.map((t) => t.name)

describe('tool groups', () => {
  it('puts every site-management tool in a non-default group and every other tool in content', () => {
    const admin = new Set(ADMIN_OPERATIONS.map((o) => o.name))
    for (const o of OPERATIONS) expect(toolGroup(o) === 'content', o.name).toBe(!admin.has(o.name))
    for (const g of TOOL_GROUPS) expect(OPERATIONS.some((o) => toolGroup(o) === g), g).toBe(true)
  })

  it('reads the tools= value from the address', () => {
    expect(parseToolGroups(undefined).groups).toEqual(['content'])
    expect(parseToolGroups('all').groups).toEqual([...TOOL_GROUPS])
    expect(parseToolGroups('site_admin, Plugins').groups).toEqual(['content', 'site_admin', 'plugins'])
    expect(parseToolGroups(['design', 'nope'])).toEqual({ groups: ['content', 'design'], unknown: ['nope'] })
  })

  it('lists content plus the two helpers by default, and every tool with no helpers when all groups are shown', () => {
    const def = names(toolList(DEFAULT_TOOL_GROUPS))
    expect(def).toContain('edit_text')
    expect(def).not.toContain('update_settings')
    expect(def.slice(-2)).toEqual(['load_tools', 'call_tool'])
    expect(names(toolList())).toEqual(OPERATIONS.map((o) => o.name))
    const some = names(toolList(['content', 'plugins']))
    expect(some).toContain('install_plugin')
    expect(some).not.toContain('invite_user')
    expect(some).toContain('load_tools')
  })
})

describe('load_tools and call_tool', () => {
  it('load_tools lists the groups, then returns full schemas for the ones asked for, and changes nothing', async () => {
    const w = await world()
    const index = (handleRpc(w.ctx, w.agent, rpc('tools/call', { name: 'load_tools', arguments: {} })) as any).result
    expect(index.isError).toBe(false)
    expect(index.structuredContent.groups.map((g: any) => g.name)).toEqual([...TOOL_GROUPS])
    expect(index.structuredContent.groups.find((g: any) => g.name === 'site_admin').tools).toContain('invite_user')
    const loaded = (handleRpc(w.ctx, w.agent, rpc('tools/call', { name: 'load_tools', arguments: { groups: ['site_admin'] } })) as any).result.structuredContent
    const tool = loaded.groups[0].tools.find((t: any) => t.name === 'update_settings')
    expect(tool.inputSchema.type).toBe('object')
    expect(tool.description.length).toBeGreaterThan(50)
    const bad = (handleRpc(w.ctx, w.agent, rpc('tools/call', { name: 'load_tools', arguments: { groups: ['everything'] } })) as any).result
    expect(bad.isError).toBe(true)
    expect(bad.structuredContent.error.code).toBe('validation_failed')
  })

  it('call_tool runs a hidden tool with the same access, deny rules and audit as a direct call', async () => {
    const w = await world()
    const r = (await handleRpc(w.ctx, w.agent, rpc('tools/call', { name: 'call_tool', arguments: { name: 'update_settings', arguments: { patch: { name: 'Renamed via call_tool' }, reason: 'The owner asked to rename the site.' } } }))) as any
    expect(r.result.isError).toBe(false)
    expect(JSON.stringify(r.result.structuredContent)).toContain('Renamed via call_tool')
    const ro = addToken(w, { name: 'Reader', access: 'read' })
    const refused = (await handleRpc(w.ctx, ro.agent, rpc('tools/call', { name: 'call_tool', arguments: { name: 'update_settings', arguments: { patch: { name: 'X' }, reason: 'The owner asked to rename the site.' } } }))) as any
    expect(refused.result.structuredContent.error.code).toBe('forbidden')
    const denied = await world([{ label: 'No settings', actions: ['manage_settings'], result: 'deny' }])
    const d = (await handleRpc(denied.ctx, denied.agent, rpc('tools/call', { name: 'call_tool', arguments: { name: 'update_settings', arguments: { patch: { name: 'X' }, reason: 'The owner asked to rename the site.' } } }))) as any
    expect(d.result.structuredContent.error.code).toBe('rule_denied')
  })

  it('a hidden tool can also be called by name directly, and call_tool will not call itself', async () => {
    const w = await world()
    const direct = (await handleRpc(w.ctx, w.agent, rpc('tools/call', { name: 'get_settings', arguments: {} }))) as any
    expect(direct.result.isError).toBe(false)
    const loop = (await handleRpc(w.ctx, w.agent, rpc('tools/call', { name: 'call_tool', arguments: { name: 'call_tool', arguments: {} } }))) as any
    expect(loop.result.structuredContent.error.code).toBe('validation_failed')
  })
})
