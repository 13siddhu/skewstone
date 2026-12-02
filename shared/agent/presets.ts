// Ready-made rule sets for an agent token, so nobody has to write JSON to get a sensible start.
// Each is an ordinary list of deny rules (see rules.ts) that only narrow what the owner can do; an admin can edit them afterwards.
import type { AgentRuleInput } from './rules'

export interface RulePreset {
  key: string
  label: string
  access: 'read' | 'draft'
  description: string
  rules: AgentRuleInput[]
}

const DENY_SITE_WIDE = ['edit_css', 'edit_menu', 'edit_banner', 'edit_footer', 'edit_header'] as const

export const RULE_PRESETS: RulePreset[] = [
  {
    key: 'read-only',
    label: 'Read only',
    access: 'read',
    description: 'Can read pages and search. Cannot change anything.',
    rules: [],
  },
  {
    key: 'drafts',
    label: 'Same as its owner',
    access: 'draft',
    description: 'Acts as the person who owns the token, with exactly their access: it can draft and publish whatever they can edit. No extra limits.',
    rules: [],
  },
  {
    key: 'takedown',
    label: 'Emergency takedown',
    access: 'draft',
    description: 'May only take links down and undo its own changes. Every other kind of change is refused.',
    rules: [{ id: 'only-takedown', label: 'Only take links down and undo', actions: ['edit_text', 'add_link', 'edit_sections', 'edit_page_details', 'create_page', ...DENY_SITE_WIDE], result: 'deny' }],
  },
  {
    key: 'copy-editor',
    label: 'Copy editor',
    access: 'draft',
    description: 'May change words and links on pages. Cannot change sections, create pages, or touch CSS, menus, banner, header or footer.',
    rules: [{ id: 'words-only', label: 'Words and links only', actions: ['edit_sections', 'edit_page_details', 'create_page', ...DENY_SITE_WIDE], result: 'deny' }],
  },
]

export const presetByKey = (key: string) => RULE_PRESETS.find((p) => p.key === key)
