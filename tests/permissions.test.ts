import { describe, expect, it } from 'vitest'
import { checkToolCall, NEVER_TOOLS, TASKS, toolsFor, type TaskType } from '../shared/ai-tasks'
import { can } from '../shared/roles'

const session = (taskType: TaskType, targetId = 'pg_1', userId = 'usr_1') => ({ taskType, targetType: TASKS[taskType].targetType, targetId, userId, state: 'active' as const })

describe('task-scoped AI tools', () => {
  it('tasks follow the edit right: publishers get page tasks, editors page types too, admins every task type', () => {
    expect(toolsFor('publisher', 'page_edit')).toContain('update_props')
    expect(toolsFor('publisher', 'template')).toEqual([])
    expect(toolsFor('editor', 'page_edit')).toContain('update_props')
    expect(toolsFor('editor', 'template')).toContain('set_template_rules')
    expect(toolsFor('editor', 'brand_design')).toContain('set_brand_tokens')
    expect(toolsFor('admin', 'template')).toContain('set_template_rules')
    expect(toolsFor('admin', 'brand_design')).toContain('set_brand_tokens')
  })

  it('a page edit session cannot touch menus, templates, brand or other pages, even for admins', () => {
    for (const role of ['editor', 'admin'] as const) {
      const base = { role, session: session('page_edit'), userId: 'usr_1' }
      expect(checkToolCall({ ...base, tool: 'update_props' }).ok).toBe(true)
      expect(checkToolCall({ ...base, tool: 'edit_menu' }).ok).toBe(false)
      expect(checkToolCall({ ...base, tool: 'set_template_rules' }).ok).toBe(false)
      expect(checkToolCall({ ...base, tool: 'set_brand_tokens' }).ok).toBe(false)
      expect(checkToolCall({ ...base, tool: 'update_props', callTargetType: 'page', callTargetId: 'pg_other' }).ok).toBe(false)
      expect(checkToolCall({ ...base, tool: 'update_props', callTargetType: 'template', callTargetId: 'pg_1' }).ok).toBe(false)
    }
  })

  it('never grants a capability that nobody has in the product, in any task', () => {
    for (const task of Object.keys(TASKS) as TaskType[]) for (const t of NEVER_TOOLS) expect(TASKS[task].tools).not.toContain(t)
  })

  it('only the owner can use an active session', () => {
    expect(checkToolCall({ role: 'admin', session: session('page_edit'), userId: 'usr_2', tool: 'get_page' }).ok).toBe(false)
    expect(checkToolCall({ role: 'editor', session: { ...session('page_edit'), state: 'ended' }, userId: 'usr_1', tool: 'get_page' }).ok).toBe(false)
  })

  it('a role downgrade takes effect on existing sessions', () => {
    expect(checkToolCall({ role: 'publisher', session: session('template', 'tpl_1'), userId: 'usr_1', tool: 'get_template' }).ok).toBe(false)
  })
})

describe('roles', () => {
  it('maps actions to roles and operator rights', () => {
    expect(can({ role: 'editor', isOperator: false }, 'page.edit')).toBe(true)
    // Access is the only rule: whoever can edit a page can publish and take it offline. There is no separate publish right.
    expect(can({ role: 'editor', isOperator: false }, 'page.unpublish')).toBe(true)
    expect(can({ role: 'publisher', isOperator: false }, 'page.edit')).toBe(true)
    expect(can({ role: 'publisher', isOperator: false }, 'page.unpublish')).toBe(true)
    expect(can({ role: 'publisher', isOperator: false }, 'page.restoreFromBin')).toBe(true)
    expect(can({ role: 'publisher', isOperator: false }, 'template.edit')).toBe(false)
    expect(can({ role: 'publisher', isOperator: false }, 'plugin.configure')).toBe(false)
    expect(can({ role: 'editor', isOperator: false }, 'template.edit')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'plugin.configure')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'plugin.install')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'sitePart.edit')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'brand.edit')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'review.read')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'embed.manage')).toBe(true)
    expect(can({ role: 'editor', isOperator: false }, 'media.delete')).toBe(true)
    expect(can({ role: 'publisher', isOperator: false }, 'review.read')).toBe(false)
    expect(can({ role: 'publisher', isOperator: false }, 'embed.manage')).toBe(false)
    expect(can({ role: 'publisher', isOperator: false }, 'media.delete')).toBe(false)
    expect(can({ role: 'editor', isOperator: false }, 'settings.manage')).toBe(false)
    expect(can({ role: 'editor', isOperator: false }, 'users.manage')).toBe(false)
    for (const a of ['plugin.install', 'sitePart.edit', 'brand.edit', 'users.manage', 'settings.manage', 'review.read'] as const) expect(can({ role: 'admin', isOperator: false }, a), a).toBe(true)
    expect(can({ role: 'admin', isOperator: false }, 'site.rollback')).toBe(true)
    expect(can({ role: 'admin', isOperator: false }, 'system.read')).toBe(false)
    expect(can({ role: 'editor', isOperator: true }, 'system.read')).toBe(true)
    // The operator is god mode: every action, whatever the role (ADR 0007, amended 2 Dec 2026).
    expect(can({ role: 'editor', isOperator: true }, 'review.read')).toBe(true)
    expect(can({ role: 'editor', isOperator: true }, 'users.manage')).toBe(true)
  })
})
