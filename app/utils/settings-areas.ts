// The settings areas, shared by the Settings grid and the navigation on each area's page.
import type { Action } from '#shared/roles'
import { areaVisible } from './area-visibility'
import type { IconName } from '../components/ui/Icon.vue'

export interface SettingsArea {
  to: string
  label: string
  note: string
  need: Action
  icon: IconName
  /** Platform operators only (install-wide, not a site role). */
  operatorOnly?: boolean
}

export const SETTINGS_AREAS: SettingsArea[] = [
  { to: '/settings/general', label: 'General', note: 'Site name, domain, and how page titles are written.', need: 'settings.manage', icon: 'settings' },
  { to: '/settings/workflow', label: 'Publishing', note: 'Anyone who can edit a thing can publish it, the assistant and agents too. Releases, rollback and the audit log.', need: 'settings.manage', icon: 'approvals' },
  { to: '/settings/integrations', label: 'Integrations', note: 'Cloudflare token and Google Workspace email.', need: 'settings.manage', icon: 'link' },
  { to: '/settings/ai', label: 'AI', note: 'Provider, key, caps, and a test call.', need: 'settings.manage', icon: 'sparkles' },
  { to: '/settings/ai-personality', label: 'AI personality', note: 'How the assistant writes: tone, spelling, and what it must not invent.', need: 'settings.manage', icon: 'sparkles' },
  { to: '/settings/choices', label: 'Checks and code', note: 'Which publish checks stop a publish, page-type rules, and custom HTML.', need: 'settings.manage', icon: 'check' },
  { to: '/settings/tracking', label: 'Tracking', note: 'Google Analytics, Tag Manager, Plausible and Cookiebot.', need: 'settings.manage', icon: 'search' },
  { to: '/settings/seo', label: 'SEO and redirects', note: 'Indexing, the default social image, and address redirects.', need: 'settings.manage', icon: 'globe' },
  { to: '/settings/security', label: 'Security', note: 'Which embed providers and hosts pages may use.', need: 'settings.manage', icon: 'warning' },
  { to: '/settings/plugins', label: 'Plugins', note: 'Install, turn on and remove plugins, and set a plugin\'s options and CSS.', need: 'plugin.configure', icon: 'strip' },
  { to: '/settings/agents', label: 'Agents', note: 'Let an AI assistant make changes, within limits you set. Tokens, rules, alerts and undo.', need: 'settings.manage', icon: 'sparkles' },
  { to: '/settings/users', label: 'Users', note: 'Invite people, change roles, or deactivate an account.', need: 'users.manage', icon: 'users' },
  { to: '/settings/publishing', label: 'Publishing', note: 'Recent releases, activity, and emergency rollback.', need: 'release.read', icon: 'external' },
  { to: '/settings/backups', label: 'Backups', note: 'Backup folder, encryption, recent runs and a button to back up now.', need: 'backups.manage', icon: 'copy' },
  { to: '/settings/domains', label: 'Domains', note: 'This site\'s web addresses, and the DNS records for a new one.', need: 'settings.manage', icon: 'globe' },
  { to: '/settings/sites', label: 'Sites', note: 'Create a new site on this builder. Platform operators only.', need: 'system.read', icon: 'globe', operatorOnly: true },
  { to: '/settings/system', label: 'System', note: 'Version, disk, queue and recent job failures.', need: 'system.read', icon: 'desktop' },
]

/** The areas this person may open: their site role for most, platform operator for install-wide ones. */
export function visibleAreas(actor: Parameters<typeof areaVisible>[1]): SettingsArea[] {
  return SETTINGS_AREAS.filter((a) => areaVisible(a, actor))
}
