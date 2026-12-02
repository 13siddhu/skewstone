// Tool groups for the MCP door (2 Dec 2026). Every tool is always callable; groups only decide what tools/list shows,
// so a model's context is not filled with tools it does not need. REST and OpenAPI always have every tool.
// Pick groups in the MCP address (/agent/mcp?tools=content,site_admin or ?tools=all), or ask with the load_tools tool.

export const TOOL_GROUPS = ['content', 'site_admin', 'design', 'plugins', 'site_ops'] as const
export type ToolGroup = (typeof TOOL_GROUPS)[number]

/** What tools/list shows when the address names no groups. */
export const DEFAULT_TOOL_GROUPS: readonly ToolGroup[] = ['content']

export const TOOL_GROUP_LABELS: Record<ToolGroup, string> = {
  content: 'Read the site and draft, publish and undo changes to pages, menus, banner, header, footer and media (shown by default).',
  site_admin: 'Settings and domain, secrets (write-only), AI personality, alerts, mail, users and roles, agent tokens, audit log, memory, backups and job status, and operator status.',
  design: 'Brand, theme and site-wide CSS (draft and publish), and page types.',
  plugins: 'List, install, turn on or off, configure and remove plugins.',
  site_ops: 'Redirects, embeds, delete, restore and unpublish pages, page versions, delete media, new menus and banners, releases and whole-site rollback.',
}

/** Which group a site-management tool belongs to, by its rule action. Tools without one are content. */
export const MANAGE_ACTION_GROUP: Record<string, ToolGroup> = {
  manage_settings: 'site_admin',
  manage_users: 'site_admin',
  manage_tokens: 'site_admin',
  read_audit: 'site_admin',
  manage_memory: 'site_admin',
  manage_backups: 'site_admin',
  operator: 'site_admin',
  manage_brand: 'design',
  manage_plugins: 'plugins',
  manage_redirects: 'site_ops',
  manage_pages: 'site_ops',
  manage_media: 'site_ops',
  rollback_site: 'site_ops',
}

export const isToolGroup = (s: string): s is ToolGroup => (TOOL_GROUPS as readonly string[]).includes(s)

/**
 * Read the `tools` value from the MCP address. Empty means the default. "all" means every group. Unknown names are
 * returned so the caller can say so; the known ones still apply. "content" is always included.
 */
export function parseToolGroups(raw: unknown): { groups: ToolGroup[]; unknown: string[] } {
  const text = Array.isArray(raw) ? raw.join(',') : typeof raw === 'string' ? raw : ''
  const names = text.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (!names.length) return { groups: [...DEFAULT_TOOL_GROUPS], unknown: [] }
  if (names.includes('all')) return { groups: [...TOOL_GROUPS], unknown: names.filter((n) => n !== 'all' && !isToolGroup(n)) }
  const groups = new Set<ToolGroup>(DEFAULT_TOOL_GROUPS)
  const unknown: string[] = []
  for (const n of names) {
    if (isToolGroup(n)) groups.add(n)
    else unknown.push(n)
  }
  return { groups: TOOL_GROUPS.filter((g) => groups.has(g)), unknown }
}
