// Agent token scope rules. A token acts as the person who owns it and has exactly that person's rights (the same `can`
// checks as the UI, the API and the assistant). Rules can only NARROW a token: a matching deny rule stops an action on
// a page or part before any draft is written. There are no publish rules, no always-allow, no floor and no review
// outcome (ADR 0005, amended 2 Dec 2026): whatever the owner may edit, the token may draft and publish.
// Pure: facts in, decision out. See docs/agent-gateway.md#rules.
import { z } from 'zod'
import { SITE_PART_KINDS, type SitePartKind } from '../site-parts'

/**
 * Content actions: drafted inside a change, and decided against the pages or parts a change touches.
 */
export const CONTENT_ACTIONS = ['edit_text', 'remove_link', 'add_link', 'edit_sections', 'edit_css', 'edit_page_details', 'create_page', 'edit_menu', 'edit_banner', 'edit_footer', 'edit_header', 'undo_change'] as const

/**
 * Site-management actions (ADR 0005, amended 2 Dec 2026: full equality of tools). Every tool a person has in the builder
 * has a tool here, checked by the same `can` with the owner's actor. These names exist only so an owner can write a deny
 * rule that closes one area to a token. Nothing refuses them on its own. A deny rule scoped to pages or parts is about
 * those pages or parts, so it never applies to these site-wide actions.
 */
export const MANAGE_ACTIONS = [
  'manage_settings',
  'manage_brand',
  'manage_users',
  'manage_tokens',
  'manage_plugins',
  'manage_redirects',
  'manage_pages',
  'manage_media',
  'manage_memory',
  'rollback_site',
  'read_audit',
  'manage_backups',
  'operator',
] as const
export type ManageAction = (typeof MANAGE_ACTIONS)[number]

export const AGENT_ACTIONS = [...CONTENT_ACTIONS, ...MANAGE_ACTIONS] as const
export type AgentAction = (typeof AGENT_ACTIONS)[number]

/** Plain words for each action, shown to the owner and to the AI (docs, rule errors, `get_site`). */
export const ACTION_LABELS: Record<AgentAction, string> = {
  manage_settings: 'Site settings, domain, tracking, SEO, AI and mail settings, secrets (write-only), the AI personality, agent alerts and Google or xAI connections',
  manage_brand: 'The brand and design: colours, fonts, logo and site-wide CSS, and page types (templates)',
  manage_users: 'See, invite and change users and their roles (the operator flag needs an operator owner)',
  manage_tokens: 'See, make, rotate, change and revoke agent tokens (secrets shown once), and pause all agents',
  manage_plugins: 'Install, enable, disable, configure and remove plugins',
  manage_redirects: 'Redirects and donation form or embed registrations',
  manage_pages: 'Delete or restore a page, take a page offline, and restore an older version',
  manage_media: 'Change or delete photos in the media library',
  manage_memory: 'Read, add and delete the assistant\'s memory',
  rollback_site: 'Roll the whole live site back to an earlier release',
  read_audit: 'Read the audit log',
  manage_backups: 'See and start backups (needs an operator or admin owner)',
  operator: 'Operator-only actions: system status and other operator-only reads',
  edit_text: 'Change words in existing text (no links added or removed, no sections added or removed)',
  remove_link: 'Take links out (the words stay, or the button or menu item goes)',
  add_link: 'Add a link, or point an existing link somewhere new',
  edit_sections: 'Add, remove, move or change sections (anything beyond plain text)',
  edit_css: 'Change custom CSS on a section (needs an admin owner, like everyone)',
  edit_page_details: 'Change a page title, address or search settings',
  create_page: 'Create a new page',
  edit_menu: 'Add, remove or rename menu items',
  edit_banner: 'Change the site-wide banner',
  edit_footer: 'Change the footer: its words, contact details, social links, tagline, layout, appearance (light or dark), links menu, legal menu and charity number',
  edit_header: 'Change the header: its Donate or Give button (add, change, remove, heart), the small utility link, whether it sits see-through over the hero, its style, appearance (light or dark) and menu',
  undo_change: 'Undo a change this token made earlier',
}

/** Old rules may carry `publish` or `review`. They still parse, and mean nothing now: only `deny` is read (`denyRules`). */
export const RULE_RESULTS = ['publish', 'review', 'deny'] as const
export type RuleResult = (typeof RULE_RESULTS)[number]

const globs = z
  .array(z.string().trim().min(1).max(200).regex(/^\/[A-Za-z0-9\-._~/]*\*?$/, { message: 'Start with / and end with * for "everything under", for example /legal/*.' }))
  .max(50)

export const ruleTargetsSchema = z
  .object({
    pageTemplates: z.array(z.string().trim().min(1).max(60)).max(50).optional().meta({ description: 'Page type keys (for example "standard" or "legal"). Leave out for any page type.' }),
    pagePaths: globs.optional().meta({ description: 'Page addresses. "/privacy" matches that page. "/legal/*" matches everything under /legal. Leave out for any address.' }),
    siteParts: z.array(z.enum(SITE_PART_KINDS)).max(4).optional().meta({ description: 'Site-wide parts: header, footer, menu, banner.' }),
  })
  .strict()

/** Limits belonged to publish rules. They are accepted so old rules parse, and ignored. */
export const ruleLimitsSchema = z
  .object({
    maxSections: z.number().int().min(0).max(100).optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    maxWords: z.number().int().min(0).max(100000).optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    allowNewLinks: z.boolean().optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    allowedLinkDomains: z.array(z.string().trim().toLowerCase().min(1).max(253)).max(50).optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    maxPerHour: z.number().int().min(1).max(1000).optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    allowMoneyPages: z.boolean().optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    maxNewPages: z.number().int().min(1).max(12).optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
    withinHours: z.number().int().min(1).max(24 * 365).optional().meta({ description: 'Old publish-rule limit. Accepted so saved rules still load; it does nothing now.' }),
  })
  .strict()

export const agentRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/).optional(),
    label: z.string().trim().min(1).max(80),
    actions: z.union([z.literal('*'), z.array(z.enum(AGENT_ACTIONS)).min(1)]),
    targets: ruleTargetsSchema.default({}),
    result: z.enum(RULE_RESULTS),
    limits: ruleLimitsSchema.default({}),
  })
  .strict()

export type AgentRule = z.infer<typeof agentRuleSchema> & { id: string }
export type AgentRuleInput = z.input<typeof agentRuleSchema>

/** Validate and number a list of rules. Ids are kept if given, otherwise r1, r2, ... Only deny rules are kept: publish and review rules (old data) are dropped. */
export function normaliseRules(input: unknown): { ok: true; rules: AgentRule[] } | { ok: false; message: string } {
  const parsed = z.array(agentRuleSchema).max(50).safeParse(input)
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'Invalid rules.' }
  const seen = new Set<string>()
  const rules = parsed.data.filter((r) => r.result === 'deny').map((r, i) => ({ ...r, id: r.id ?? `r${i + 1}` }))
  for (const r of rules) {
    if (seen.has(r.id)) return { ok: false, message: `Two rules share the id "${r.id}".` }
    seen.add(r.id)
  }
  return { ok: true, rules }
}

export type PartTarget =
  | { type: 'page'; id: string; path: string; template: string; label: string }
  | { type: 'site_part'; id: string; partKind: SitePartKind; label: string }

export interface PartStats {
  sectionsTouched: number
  wordsChanged: number
  linksAdded: number
  linksRemoved: number
  /** Where added links go: a domain, "(this site)", "mailto" or "tel". */
  newLinkDomains: string[]
}

export interface PartFacts {
  target: PartTarget
  actions: AgentAction[]
  stats: PartStats
}

export interface DecideInput {
  rules: AgentRule[]
}

export type DecisionOutcome = 'publish' | 'deny'

export interface PartDecision {
  target: PartTarget
  outcome: DecisionOutcome
  reasons: string[]
  ruleIds: string[]
}

export interface ChangeDecision {
  outcome: DecisionOutcome
  parts: PartDecision[]
  /** Short sentences for the AI and the owner. */
  reasons: string[]
  /** Deny rules (by id) that stopped it, for the audit log. */
  ruleIds: string[]
}

export function globMatches(glob: string, path: string): boolean {
  if (glob.endsWith('*')) return path.startsWith(glob.slice(0, -1))
  return path === glob
}

export function ruleCoversAction(rule: Pick<AgentRule, 'actions'>, action: AgentAction): boolean {
  return rule.actions === '*' || rule.actions.includes(action)
}

export function ruleMatchesTarget(rule: Pick<AgentRule, 'targets'>, target: PartTarget): boolean {
  const { pageTemplates, pagePaths, siteParts } = rule.targets
  const hasPage = !!(pageTemplates?.length || pagePaths?.length)
  const hasPart = !!siteParts?.length
  if (!hasPage && !hasPart) return true
  if (target.type === 'page') {
    if (!hasPage) return false
    if (pageTemplates?.length && !pageTemplates.includes(target.template)) return false
    if (pagePaths?.length && !pagePaths.some((g) => globMatches(g, target.path))) return false
    return true
  }
  return hasPart && !!siteParts?.includes(target.partKind)
}

const targetName = (t: PartTarget) => (t.type === 'page' ? `the page "${t.label}" (${t.path})` : `the ${t.partKind}`)

function decidePart(part: PartFacts, input: DecideInput): PartDecision {
  const name = targetName(part.target)
  const denied = part.actions.flatMap((a) => input.rules.filter((r) => r.result === 'deny' && ruleCoversAction(r, a) && ruleMatchesTarget(r, part.target)).map((r) => ({ a, r })))
  if (denied.length) {
    const first = denied[0]!
    return { target: part.target, outcome: 'deny', reasons: [`Rule "${first.r.label}" does not allow "${first.a}" on ${name}.`], ruleIds: [...new Set(denied.map((d) => d.r.id))] }
  }
  return { target: part.target, outcome: 'publish', reasons: [`No rule stops this on ${name}. The token's owner can edit and publish it.`], ruleIds: [] }
}

/** Decide a whole change: a deny rule on any part stops it, otherwise it can be published. No partial publishing. */
export function decideChange(parts: PartFacts[], input: DecideInput): ChangeDecision {
  const decisions = parts.map((p) => decidePart(p, input))
  const deny = decisions.find((d) => d.outcome === 'deny')
  const outcome: DecisionOutcome = deny ? 'deny' : 'publish'
  const reasons = deny ? deny.reasons : decisions.length === 0 ? ['The change has no parts yet.'] : decisions.flatMap((d) => d.reasons)
  return { outcome, parts: decisions, reasons: [...new Set(reasons)], ruleIds: [...new Set(decisions.flatMap((d) => d.ruleIds))] }
}

/** Can this action be staged at all? A deny rule stops it before any draft is written. */
export function stagingDenial(rules: AgentRule[], action: AgentAction, target: PartTarget): AgentRule | null {
  return rules.find((r) => r.result === 'deny' && ruleCoversAction(r, action) && ruleMatchesTarget(r, target)) ?? null
}

/**
 * Is a site-management action closed to this token? Only a deny rule the owner wrote can say so, and only an unscoped one
 * (no page types, addresses or site parts): a deny scoped to some pages is about those pages, not about the site settings.
 */
export function manageDenial(rules: AgentRule[], action: ManageAction): AgentRule | null {
  const scoped = (r: AgentRule) => !!(r.targets.pageTemplates?.length || r.targets.pagePaths?.length || r.targets.siteParts?.length)
  return rules.find((r) => r.result === 'deny' && !scoped(r) && (r.actions === '*' || r.actions.includes(action))) ?? null
}

export const isManageAction = (action: string): action is ManageAction => (MANAGE_ACTIONS as readonly string[]).includes(action)
