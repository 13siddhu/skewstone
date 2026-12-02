// A small MCP server (streamable HTTP, stateless, JSON responses only) over the operation table.
// Spec: modelcontextprotocol.io, revision 2025-06-18. Handles initialize, ping, tools, resources and prompts.
// The HTTP route does authentication; this file turns one JSON-RPC message into one reply.
import type { ServiceCtx } from '../context'
import { AppError } from '../errors'
import { getSite } from './gateway'
import { strippedSoul } from '../soul'
import { PROMPTS, RESOURCES, SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_TITLE } from './mcp-docs'
import { ERROR_CATALOG, OPERATIONS, callOperation, inputJsonSchema, operationAnnotations, toolDescription, type Operation } from './operations'
import type { SignedInAgent } from './tokens'
import { DEFAULT_TOOL_GROUPS, MANAGE_ACTION_GROUP, TOOL_GROUPS, TOOL_GROUP_LABELS, type ToolGroup } from '../../../shared/agent/toolsets'

export const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const
export const SERVER_VERSION = '1.0.0'

type Id = string | number | null
export interface RpcRequest {
  jsonrpc: '2.0'
  id?: Id
  method: string
  params?: Record<string, unknown>
}
export type RpcReply = { jsonrpc: '2.0'; id: Id; result: unknown } | { jsonrpc: '2.0'; id: Id; error: { code: number; message: string; data?: unknown } }

const ok = (id: Id, result: unknown): RpcReply => ({ jsonrpc: '2.0', id, result })
const fail = (id: Id, code: number, message: string, data?: unknown): RpcReply => ({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } })

/** The group a tool belongs to (shared/agent/toolsets.ts). Site-management tools by their rule action; the rest are content. */
export function toolGroup(o: Operation): ToolGroup {
  return (o.action && MANAGE_ACTION_GROUP[o.action]) || 'content'
}

function toolEntry(o: Operation) {
  return { name: o.name, title: o.doc.summary, description: toolDescription(o), inputSchema: inputJsonSchema(o), annotations: operationAnnotations(o) }
}

/** MCP-only helpers, listed whenever some groups are not shown. They are not REST operations. */
export const META_TOOLS = ['load_tools', 'call_tool'] as const

function metaTools(hidden: ToolGroup[]) {
  const groupList = hidden.map((g) => `${g}: ${TOOL_GROUP_LABELS[g]}`).join(' ')
  return [
    {
      name: 'load_tools',
      title: 'Load more tools (site admin, design, plugins, site operations).',
      description: `Only the content tools are listed by default, to keep your context small. This returns the full description and input schema of every tool in the groups you name, so you can use them with call_tool (or your client may let you call them by name). Groups not listed now: ${groupList} Call it with no groups to see each group's tool names. The person can also connect with /agent/mcp?tools=all (or ?tools=site_admin,design) to list them all from the start. Loading changes nothing on the site and is not a permission: what a tool may do is still your owner's access and deny rules.`,
      inputSchema: { type: 'object', properties: { groups: { type: 'array', items: { type: 'string', enum: [...TOOL_GROUPS] }, maxItems: TOOL_GROUPS.length, description: 'Groups to load, like ["site_admin"]. Leave out to list the groups and their tool names only.', examples: [['site_admin']] } }, additionalProperties: false },
      annotations: { title: 'Load more tools', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
      name: 'call_tool',
      title: 'Call any gateway tool by name, including ones load_tools described.',
      description: 'Runs one tool by name with its arguments, exactly as if you had called it directly: same access check, deny rules, rate limits and audit. Use it for tools that load_tools described but your client does not list. Returns that tool\'s reply.',
      inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 64, description: 'The tool name, like "update_settings".', examples: ['update_settings'] }, arguments: { type: 'object', description: 'The tool input, as its schema in load_tools says.', examples: [{ patch: { name: 'Riverside Community Pantry' }, reason: 'The owner asked to rename the site.' }] } }, required: ['name'], additionalProperties: false },
      annotations: { title: 'Call a tool by name', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
  ]
}

/** tools/list for the chosen groups. With every group shown there are no helper tools. */
export function toolList(groups: readonly ToolGroup[] = TOOL_GROUPS) {
  const shown = new Set(groups)
  const listed = OPERATIONS.filter((o) => shown.has(toolGroup(o))).map(toolEntry)
  const hidden = TOOL_GROUPS.filter((g) => !shown.has(g))
  return hidden.length ? [...listed, ...metaTools(hidden)] : listed
}

/** The reply of load_tools. */
export function loadTools(input: unknown) {
  const raw = (input && typeof input === 'object' ? (input as Record<string, unknown>).groups : undefined) ?? []
  if (!Array.isArray(raw) || raw.some((g) => typeof g !== 'string' || !(TOOL_GROUPS as readonly string[]).includes(g))) {
    throw new AppError('validation_failed', `groups must be a list of: ${TOOL_GROUPS.join(', ')}.`, [{ path: 'groups', message: 'Unknown group.' }])
  }
  const wanted = raw as ToolGroup[]
  if (!wanted.length) {
    return { groups: TOOL_GROUPS.map((g) => ({ name: g, about: TOOL_GROUP_LABELS[g], tools: OPERATIONS.filter((o) => toolGroup(o) === g).map((o) => o.name) })), next_steps: 'Call load_tools with the groups you need to get their full descriptions and schemas.' }
  }
  return {
    groups: wanted.map((g) => ({ name: g, about: TOOL_GROUP_LABELS[g], tools: OPERATIONS.filter((o) => toolGroup(o) === g).map(toolEntry) })),
    next_steps: 'Call these with call_tool { name, arguments }, or by name if your client allows it. Each still checks your owner\'s access and deny rules.',
  }
}

/** What a failed tool call looks like to the model: the code, the message, and what to do about it. */
export function errorText(error: AppError): string {
  const doc = ERROR_CATALOG.find((e) => e.code === error.code)
  const lines = [`ERROR ${error.code}: ${error.message}`]
  if (doc) lines.push(`What to do: ${doc.recovery}`)
  const body = error.toBody().error as Record<string, unknown>
  const { code: _c, message: _m, ...rest } = body
  if (Object.keys(rest).length) lines.push(`Details: ${JSON.stringify(rest)}`)
  return lines.join('\n')
}

function toolBody(result: unknown) {
  return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false as const }
}

function toolResult(ctx: ServiceCtx, agent: SignedInAgent, params: Record<string, unknown>) {
  let name = typeof params.name === 'string' ? params.name : ''
  let args: unknown = params.arguments ?? {}
  try {
    if (name === 'load_tools') return toolBody(loadTools(args))
    if (name === 'call_tool') {
      const inner = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
      name = typeof inner.name === 'string' ? inner.name : ''
      if ((META_TOOLS as readonly string[]).includes(name)) throw new AppError('validation_failed', 'call_tool runs gateway tools, not load_tools or call_tool.', [{ path: 'name', message: 'Not a gateway tool.' }])
      args = inner.arguments ?? {}
    }
    const result = callOperation(ctx, agent, name, args)
    if (result instanceof Promise) {
      return result.then(toolBody, (error: unknown) => {
        if (error instanceof AppError) return { content: [{ type: 'text', text: errorText(error) }], structuredContent: error.toBody(), isError: true as const }
        throw error
      })
    }
    return toolBody(result)
  } catch (error) {
    if (error instanceof AppError) return { content: [{ type: 'text', text: errorText(error) }], structuredContent: error.toBody(), isError: true as const }
    throw error
  }
}

/** Handle one JSON-RPC message. Returns null for notifications (the HTTP layer answers 202). */
export function handleRpc(ctx: ServiceCtx, agent: SignedInAgent, msg: RpcRequest, opts: { groups?: readonly ToolGroup[] } = {}): RpcReply | Promise<RpcReply> | null {
  const id = msg.id ?? null
  const isNotification = msg.id === undefined
  const params = msg.params ?? {}
  if (isNotification) return null
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      const version = (MCP_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_VERSIONS[0]
      return ok(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false }, prompts: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
        instructions: SERVER_INSTRUCTIONS,
      })
    }
    case 'ping':
      return ok(id, {})
    case 'tools/list':
      return ok(id, { tools: toolList(opts.groups ?? DEFAULT_TOOL_GROUPS) })
    case 'tools/call': {
      const produced = toolResult(ctx, agent, params)
      if (produced instanceof Promise) return produced.then((value) => ok(id, value))
      return ok(id, produced)
    }
    case 'resources/list':
      return ok(id, { resources: [{ uri: 'sitebuilder://you', name: 'you', title: 'Your permissions right now', description: 'Live: what this token may do, its rules and rate limits. The same as get_site.', mimeType: 'application/json' }, { uri: 'sitebuilder://soul', name: 'soul', title: 'Site personality', description: 'The site tone of voice, with comments removed. Read-only. An owner who may manage settings changes it with update_soul (site_admin group). It does not change what this token may do.', mimeType: 'text/markdown' }, ...RESOURCES.map(({ uri, name, title, description, mimeType }) => ({ uri, name, title, description, mimeType }))] })
    case 'resources/templates/list':
      return ok(id, { resourceTemplates: [] })
    case 'resources/read': {
      const uri = typeof params.uri === 'string' ? params.uri : ''
      if (uri === 'sitebuilder://you') return ok(id, { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(getSite(ctx, agent), null, 2) }] })
      if (uri === 'sitebuilder://soul') return ok(id, { contents: [{ uri, mimeType: 'text/markdown', text: strippedSoul(ctx) }] })
      const res = RESOURCES.find((r) => r.uri === uri)
      if (!res) return fail(id, -32002, `No resource ${uri}. Use resources/list.`, { uri })
      return ok(id, { contents: [{ uri, mimeType: res.mimeType, text: res.text() }] })
    }
    case 'prompts/list':
      return ok(id, { prompts: PROMPTS.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args })) })
    case 'prompts/get': {
      const prompt = PROMPTS.find((p) => p.name === params.name)
      if (!prompt) return fail(id, -32602, `No prompt ${String(params.name)}. Use prompts/list.`)
      const args = Object.fromEntries(Object.entries((params.arguments ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
      const missing = prompt.arguments.filter((a) => a.required && !args[a.name]).map((a) => a.name)
      if (missing.length) return fail(id, -32602, `Missing arguments: ${missing.join(', ')}.`)
      return ok(id, { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: prompt.render(args) } }] })
    }
    case 'logging/setLevel':
      return ok(id, {})
    default:
      return fail(id, -32601, `Method not found: ${msg.method}`)
  }
}

/** Parse a POST body (one message or a batch) into messages. Returns an error reply if it is not JSON-RPC. */
export function parseRpc(body: unknown): { messages: RpcRequest[]; batch: boolean } | { error: RpcReply } {
  const list = Array.isArray(body) ? body : [body]
  if (!list.length) return { error: fail(null, -32600, 'Empty batch.') }
  const messages: RpcRequest[] = []
  for (const m of list) {
    if (!m || typeof m !== 'object' || (m as RpcRequest).jsonrpc !== '2.0' || typeof (m as RpcRequest).method !== 'string') {
      // A reply or response message from the client: nothing to do, accepted silently.
      if (m && typeof m === 'object' && ('result' in m || 'error' in m)) continue
      return { error: fail(null, -32600, 'Not a JSON-RPC 2.0 request.') }
    }
    messages.push(m as RpcRequest)
  }
  return { messages, batch: Array.isArray(body) }
}
