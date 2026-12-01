// Types and small helpers for Settings > Agents (the agent gateway, ADR 0018).
export interface AgentTokenItem {
  id: string
  name: string
  prefix: string
  access: 'read' | 'draft'
  status: 'active' | 'paused' | 'revoked'
  pausedReason: string | null
  limits: Record<string, number>
  ipAllow: string[] | null
  expiresAt: string | null
  createdAt: string
  lastUsedAt: string | null
  lastUsedIp: string | null
}

export interface AgentChangeItem {
  id: string
  title: string
  status: 'open' | 'review' | 'publishing' | 'published' | 'discarded' | 'undone' | 'failed'
  reason: string
  tokenId: string
  tokenName: string
  createdAt: string
  publishedAt: string | null
  undoOf: string | null
  targets: { type: 'page' | 'site_part'; id: string; label: string; path: string | null }[]
}

export interface AgentAuditItem {
  id: string
  at: string
  actorType: string
  actorId: string | null
  action: string
  targetType: string | null
  targetId: string | null
  details: Record<string, unknown> | null
  tokenName: string | null
}

export const CHANGE_STATUS_LABELS: Record<AgentChangeItem['status'], string> = {
  open: 'Draft',
  review: 'Not published (from before approvals were removed)',
  publishing: 'Publishing',
  published: 'Live',
  discarded: 'Discarded',
  undone: 'Undone',
  failed: 'Failed to publish',
}

export function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never'
}

/** Plain words for an audit action. Unknown actions are shown as they are. */
export const AUDIT_LABELS: Record<string, string> = {
  'agent.token.created': 'Token made',
  'agent.token.updated': 'Token changed',
  'agent.token.revoked': 'Token revoked',
  'agent.token.auto_paused': 'Token paused automatically',
  'agent.paused_all': 'All agents paused',
  'agent.resumed_all': 'All agents resumed',
  'agent.change.created': 'Agent started a change',
  'agent.call.blocked': 'Blocked attempt',
  'agent.change.edited': 'Agent made a draft',
  'agent.change.published': 'Agent published',
  'agent.change.discarded': 'Agent discarded a draft',
  'agent.change.undone': 'Change undone',
  'agent.webhook.updated': 'Alert settings changed',
  'agent.webhook.test': 'Test alert sent',
  'review.approved_admin_undo': 'Undo approved by an admin',
  'publish.requested': 'Published',
}
