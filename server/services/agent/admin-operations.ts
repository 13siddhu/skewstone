// Site-management tools: everything a person can do in the builder that is not editing page content. Each one calls the
// same core service as the builder's own API, with the token owner's actor and the same `can` check, so an agent has
// exactly its owner's access (ADR 0005, amended 2 Dec 2026: full equality of tools). Only a deny rule the owner wrote
// can close an area to a token (callOperation checks `manageDenial`). Secrets are write-only: nothing here returns one.
//
// Tokens act with their owner's full rights, minting included (Spencer, 7 Dec 2026): an admin or operator token can
// create_token and rotate_token, and gets the new secret back once, never above its own rights (services/agent/tokens.ts).
// Not here, on purpose: restoring a backup (an offline command-line step for people too: `npm run backup -- restore`).
import { z } from 'zod'
import { ROLES_WITH_NONE, can, type Action } from '../../../shared/roles'
import type { ManageAction } from '../../../shared/agent/rules'
import { agentRuleSchema } from '../../../shared/agent/rules'
import { settingsPatchSchema } from '../../../shared/settings'
import { templateRulesSchema } from '../../../shared/templates'
import { USER_SECRET_NAMES } from '../auth'
import { AppError, forbidden } from '../errors'
import type { ServiceCtx } from '../context'
import { getSettings, updateSettings } from '../settings'
import { getSoul, saveSoul } from '../soul'
import { writeSecret, listUsers, inviteAndNotify, listAudit, jobStatus, listBackups, startBackup } from '../site-admin'
import { updateUser } from '../users'
import { createAgentToken, listAgentTokens, revokeAgentToken, setAgentsPaused, TOKEN_DEFAULT_EXPIRY_DAYS, updateAgentToken } from './tokens'
import { regenerateAgentToken } from './user-tokens'
import { setWebhook, webhookView } from './webhook'
import { editBrand, getBrand, listBrandVersions } from '../brand'
import { publishBrand, publishTemplate } from '../publish-now'
import { createTemplateDraft, editTemplate, getTemplate, listTemplates } from '../templates'
import { approvePlugin, disablePlugin, enablePlugin, listPlugins, rejectPluginProposal, removePluginData, savePluginCss, savePluginSettings, uninstallPlugin } from '../plugins/lifecycle'
import { installPluginArchive, preparePluginArchive } from '../plugins/install'
import { checkPluginFiles } from '../../../shared/plugins/check'
import { saveComponentSettings } from '../components'
import { SCAFFOLD_CATEGORIES, scaffoldPlugin } from '../../../shared/plugins/scaffold'
import { installFromRepository, listRepository, RepoError } from '../plugins/repository'
import { packFiles } from '../plugins/pack-files'
import { createRedirect, deleteRedirect, listRedirects } from '../redirects'
import { createEmbed, listEmbeds } from '../site'
import { binMedia } from '../media'
import { binPage, listBin, listVersions, restoreFromBin, restoreVersion } from '../pages'
import { listReleases, rollbackSite, unpublishPage } from '../publish'
import { addSitePart } from '../site-parts'
import { addMemory, deleteMemory, listMemory, MEMORY_MAX_CHARS } from '../memory'
import { sendTestEmail } from '../email'
import { disconnectGoogle, startGoogleConnect } from '../gmail'
import { disconnectXaiOauth } from '../xai-oauth'
import { testAiConnection } from '../ai-loop'
import { systemStatus } from '../system'
import { assertCanPublish, takeCall } from './limits'
import { resolvePage } from './gateway'
import type { Operation, OperationDoc } from './operations'
import type { SignedInAgent } from './tokens'

// ---------------------------------------------------------------------------------------------------------------------
// Inputs

const reason = z
  .string()
  .trim()
  .min(5, { message: 'Say why in a sentence (at least 5 characters).' })
  .max(500)
  .meta({ description: 'Who asked and what they asked, in one or two plain sentences of your own. Recorded in the audit log. Never put a secret or website text here.', examples: ['The owner asked in chat to turn on indexing.'] })

const ident = (what: string, example: string) => z.string().trim().min(1).max(80).meta({ description: what, examples: [example] })
const pageRef = {
  page_id: z.string().trim().max(80).optional().meta({ description: 'The page id from list_pages. Give this or `path`.' }),
  path: z.string().trim().max(300).optional().meta({ description: 'The page address, for example "/privacy". Give this or `page_id`.' }),
}
const note = z.string().trim().max(1000).optional().meta({ description: 'An optional note kept with the publish record.' })
const paging = {
  page: z.coerce.number().int().min(1).optional().meta({ description: 'Page number, from 1.' }),
  page_size: z.coerce.number().int().min(1).max(100).optional().meta({ description: 'Rows per page, up to 100. Default 25.' }),
}
const none = z.object({}).strict()
const withReason = z.object({ reason }).strict()

const I = {
  getSettings: none,
  updateSettings: z.object({ patch: settingsPatchSchema.meta({ description: 'Any subset of: name, primaryDomain (the public domain, like example.org), titlePattern, allowedEmbedProviders, tracking, seo, ai, mail. Only the fields you send change.' }), reason }).strict(),
  writeSecret: z.object({ name: z.enum(USER_SECRET_NAMES), value: z.string().min(1).max(4000).meta({ description: 'The new secret value. It is stored encrypted and can never be read back.' }), reason }).strict(),
  setAgentAlerts: z.object({ url: z.string().max(500).nullable().meta({ description: 'The https address that receives alerts, or null to turn alerts off.' }), events: z.array(z.enum(['published', 'blocked', 'token_paused'])).max(3), secret: z.string().min(8).max(200).nullable().optional().meta({ description: 'Signing secret (write-only). A string sets it, null removes it, leave out to keep it.' }), reason }).strict(),
  sendTestEmail: z.object({ to: z.string().trim().toLowerCase().max(254).optional().meta({ description: 'Where to send it. Default: the owner\'s own address.' }), reason }).strict(),
  listUsers: none,
  inviteUser: z.object({ email: z.string().trim().email().max(254), name: z.string().trim().min(1).max(100), role: z.enum(ROLES_WITH_NONE).meta({ description: 'publisher, editor or admin (the ladder: admin > editor > publisher), or none (operators only).' }), is_operator: z.boolean().optional().meta({ description: 'Operator flag (god mode). Only an operator owner may set it.' }), active: z.boolean().optional().meta({ description: 'true: active now, no password or invite email, so it can own a token at once. Forgot password sets one later.' }), reason }).strict(),
  updateUser: z.object({ user_id: ident('The user id from list_users.', 'usr_01K...'), role: z.enum(ROLES_WITH_NONE).optional(), is_operator: z.boolean().optional(), status: z.enum(['active', 'deactivated']).optional(), reason }).strict(),
  updateToken: z
    .object({
      token_id: ident('The token id from list_tokens.', 'agt_01K...'),
      name: z.string().trim().min(1).max(80).optional(),
      access: z.enum(['read', 'draft']).optional(),
      rules: z.array(agentRuleSchema).max(50).optional().meta({ description: 'The full list of deny rules (replaces the old list).' }),
      expires_at: z.iso.datetime().nullable().optional(),
      ip_allow: z.array(z.string().trim().min(1).max(64)).max(20).nullable().optional(),
      limits: z.object({ readPerMinute: z.number().int(), writePerMinute: z.number().int(), publishPerHour: z.number().int(), publishPerDay: z.number().int() }).partial().strict().optional(),
      status: z.enum(['active', 'paused']).optional(),
      reason,
    })
    .strict(),
  revokeToken: z.object({ token_id: ident('The token id from list_tokens.', 'agt_01K...'), reason }).strict(),
  createToken: z
    .object({
      name: z.string().trim().min(1).max(80).meta({ description: 'A name people will recognise, for example "Claude Code, Sam".' }),
      owner_user_id: ident('The user the token acts as (from list_users). Leave out for your own owner.', 'usr_01K...').optional(),
      access: z.enum(['read', 'draft']).default('draft'),
      expires_in_days: z.number().int().min(1).max(3650).nullable().default(TOKEN_DEFAULT_EXPIRY_DAYS).meta({ description: `Days until the token stops working. Default ${TOKEN_DEFAULT_EXPIRY_DAYS}. null for never.` }),
      reason,
    })
    .strict(),
  rotateToken: z.object({ token_id: ident('The token id from list_tokens.', 'agt_01K...'), reason }).strict(),
  setAgentsPaused: z.object({ paused: z.boolean().meta({ description: 'true stops every token at once (this one too, after this call). false resumes.' }), reason }).strict(),
  getBrand: none,
  editBrand: z
    .object({
      set: z.record(z.string(), z.unknown()).optional().meta({ description: 'Brand fields to set, merged over the current draft at the top level (for example { "customCss": "..." } or { "tokens": {...} }). Read get_brand first for the shape.' }),
      unset: z.array(z.string().max(40)).max(20).optional().meta({ description: 'Top-level brand fields to remove (for example "customCss" to clear site-wide CSS).' }),
      reason,
    })
    .strict(),
  publishBrand: z.object({ note, reason }).strict(),
  pageTypeRef: { id: z.string().trim().max(80).optional().meta({ description: 'The page type id from list_page_types.' }), key: z.string().trim().max(40).optional().meta({ description: 'Or its key, like "campaign".' }) },
  listPlugins: none,
  listRepo: z.object({ repo_url: z.string().max(300).optional() }).strict(),
  installPlugin: z.object({
    files: z.record(z.string().trim().min(1).max(120), z.string().max(512 * 1024)).meta({ description: 'Text files for one plugin, keyed by path inside the package. Only .json, .html, .css, .svg, .js. At most 32 files and 512 KiB. Include plugin.json.', examples: [{ 'plugin.json': '{"id":"acme-note"}', 'note.html': '<section>Hello</section>' }] }),
    trust_scripts: z.boolean().optional().meta({ description: 'Set true only after the person agrees this self-installed plugin may run its own JavaScript on the public site. Official packages do not need it.' }),
    confirm_origins: z.boolean().optional().meta({ description: 'Set true after the person agrees to the external addresses this plugin asks for. Needed when the site lets the installer confirm those addresses (the default). Ignored when an operator must approve them.' }),
    reason,
  }).strict(),
  installFromRepo: z.object({
    plugin_id: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    version: z.string().min(1).max(32),
    repo_url: z.string().max(300).optional(),
    trust_scripts: z.boolean().optional().meta({ description: 'Set true only after the person agrees this self-installed plugin may run its own JavaScript on the public site. Official packages do not need it.' }),
    confirm_origins: z.boolean().optional().meta({ description: 'Set true after the person agrees to the external addresses this plugin asks for. Needed when the site lets the installer confirm those addresses (the default). Ignored when an operator must approve them.' }),
    reason,
  }).strict(),
  pluginRef: ident('The plugin id (like "acme-note") from list_plugins.', 'acme-note'),
  createRedirect: z.object({ from_path: z.string().max(300).meta({ description: 'The old address, starting with /.' }), to_path: z.string().max(500).meta({ description: 'Where it goes: an address on this site or a full https link.' }), status_code: z.union([z.literal(301), z.literal(302)]).optional(), reason }).strict(),
  createEmbed: z.object({ provider: z.string().min(1).max(40).meta({ description: 'virtuous, youtube, tally or google_forms.' }), name: z.string().trim().min(1).max(100), config: z.record(z.string(), z.string().max(100)).meta({ description: 'Provider fields, for example { "formId": "..." }.' }), reason }).strict(),
  mediaRef: ident('The media id from list_media.', 'med_01K...'),
  pageVersion: ident('The version id from list_page_versions.', 'ver_01K...'),
  createSitePart: z.object({ kind: z.enum(['menu', 'banner']), label: z.string().trim().min(1).max(60), reason }).strict(),
  audit: z.object({ ...paging, target_type: z.string().max(40).optional(), target_id: z.string().max(64).optional(), actor_id: z.string().max(64).optional() }).strict(),
  addMemory: z.object({ scope: z.enum(['site', 'user']), text: z.string().trim().min(1).max(MEMORY_MAX_CHARS), reason }).strict(),
  jobId: z.object({ job_id: ident('A job id returned by another tool.', 'job_01K...') }).strict(),
}

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

const HINT_SECURITY = ' Not enforced, just good practice: this changes who can get in or what is exposed, so say what you will change and let the person confirm first.'
const HINT_DESTRUCTIVE = ' Not enforced, just good practice: say what will be lost and let the person confirm first, unless they asked for exactly this.'
const HINT_SECRET = ' Not enforced, just good practice: prefer that the person types a secret into Settings themselves, because anything you are given passes through this chat.'
const READ_EFFECT = 'Nothing changes. Safe to call at any time.'

/** The token's owner as the core sees them: the same actor the builder would use. */
const actorOf = (agent: SignedInAgent) => agent.actor

function need(agent: SignedInAgent, action: Action, what: string): void {
  if (!can(agent.actor, action)) throw forbidden(`Your owner may not ${what}.`)
}

/** Keep the origin and drop any path, query or login: an alert address can itself be a credential. */
export function redactUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw)
    return `${u.protocol}//${u.host}/… (path hidden)`
  } catch {
    return '(hidden)'
  }
}

function safeSettings(ctx: ServiceCtx, agent: SignedInAgent) {
  need(agent, 'settings.manage', 'manage settings')
  const s = getSettings(ctx)
  return { ...s, settings: { ...s.settings, agent: { ...s.settings.agent, webhook: { ...s.settings.agent.webhook, url: redactUrl(s.settings.agent.webhook.url) } } } }
}

function pickTemplate(ctx: ServiceCtx, input: { id?: string; key?: string }) {
  const all = listTemplates(ctx)
  const row = input.id ? all.find((t) => t.id === input.id) : input.key ? all.find((t) => t.key === input.key) : undefined
  if (!row) throw new AppError('not_found', 'No page type matches. Use list_page_types for the keys, or give its id.')
  return row
}

function merge(current: Record<string, unknown>, set?: Record<string, unknown>, unset?: string[]) {
  const next: Record<string, unknown> = { ...current, ...(set ?? {}) }
  for (const key of unset ?? []) delete next[key]
  return next
}

function publishLimited<T>(ctx: ServiceCtx, agent: SignedInAgent, send: () => T): T {
  assertCanPublish(ctx, agent.token)
  const out = send()
  takeCall(ctx, agent.token, 'publish')
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Table

interface M<T extends z.ZodType> {
  name: string
  action: ManageAction
  read?: boolean
  method?: 'GET' | 'POST'
  path: string
  input: T
  run: (ctx: ServiceCtx, agent: SignedInAgent, input: z.output<T>) => unknown
  summary: string
  what: string
  use: string
  not: string
  before?: string
  effect?: string
  returns: string
  hint?: string
  example: Record<string, unknown>
  exampleNote?: string
  errors?: OperationDoc['errors']
}


/** Plain-words descriptions for fields whose meaning is the same wherever they appear, added where a tool did not give one. */
const FIELD_DESC: Record<string, string> = {
  name: 'A name, in plain words.',
  email: 'The person\'s email address.',
  role: 'publisher, editor or admin (the ladder: admin > editor > publisher), or none (operators only).',
  is_operator: 'The operator flag (god mode). Only an operator owner may set or clear it.',
  status: 'active or deactivated (for a user); active or paused (for a token).',
  access: 'read (cannot change anything) or draft (acts as its owner).',
  expires_at: 'When the token stops working (ISO date and time), or null for never.',
  ip_allow: 'IP addresses or IPv4 ranges (like 203.0.113.0/24) the token may be used from, or null for anywhere.',
  limits: 'Rate limits to change: readPerMinute, writePerMinute, publishPerHour, publishPerDay.',
  events: 'Which alerts to send: published, blocked, token_paused.',
  unset: 'Top-level fields to remove.',
  repo_url: 'Optional: a different https plugin repository. Leave out for the official one.',
  plugin_id: 'The plugin id from list_plugin_repository.',
  version: 'The version to install.',
  enabled: 'true to turn on, false to turn off.',
  decision: 'approve or reject.',
  status_code: '301 (permanent, the default) or 302 (temporary).',
  kind: 'menu or banner.',
  label: 'A short label for people to recognise it.',
  scope: 'site (everyone, admins only) or user (the owner\'s own notes).',
  text: 'The note, up to 300 characters.',
  target_type: 'Only events about this kind of thing (page, user, site ...).',
  target_id: 'Only events about this id.',
  actor_id: 'Only events caused by this user id.',
}

/** Give every field a description (the MCP docs test and the models both need one), keeping the schema strict. */
function described<T extends z.ZodType>(input: T): T {
  if (!(input instanceof z.ZodObject)) return input
  const shape = input.shape as Record<string, z.ZodType>
  const next: Record<string, z.ZodType> = {}
  for (const [key, field] of Object.entries(shape)) next[key] = field.meta()?.description || !FIELD_DESC[key] ? field : field.meta({ description: FIELD_DESC[key] })
  return z.object(next).strict() as unknown as T
}

const m = <T extends z.ZodType>(o: M<T>): Operation => {
  const read = !!o.read
  const doc: OperationDoc = {
    summary: o.summary,
    what: o.what,
    useWhen: [o.use],
    dontUseWhen: [o.not],
    before: o.before ? [o.before] : [],
    effect: (read ? READ_EFFECT : (o.effect ?? 'Changes the site at once (live).')) + (o.hint ?? ''),
    returns: o.returns,
    ...(o.errors ? { errors: o.errors } : {}),
    example: { input: o.example, note: o.exampleNote ?? 'The owner asked for this.' },
  }
  return { name: o.name, level: read ? 'read' : 'manage', action: o.action, method: o.method ?? (read ? 'GET' : 'POST'), path: o.path, input: described(o.input), run: o.run as Operation['run'], doc }
}

const wantsRepo = (e: unknown): never => {
  if (e instanceof RepoError) throw new AppError('validation_failed', e.message, [{ path: 'repository', message: e.message }])
  throw e
}

export const ADMIN_OPERATIONS: Operation[] = [
  // ------------------------------------------------------------------ settings
  m({
    name: 'get_settings', action: 'manage_settings', read: true, path: '/manage/settings', input: I.getSettings,
    run: (ctx, agent) => safeSettings(ctx, agent),
    summary: 'Read the site settings: name, domain, tracking, SEO, AI and mail setup.',
    what: 'Returns the site name, public domain, title pattern, tracking ids, SEO, AI and mail settings, which secrets are set (yes or no, never the values) and the agent alert setup (address shortened).',
    use: 'Before changing a setting, or when asked how the site is configured.', not: 'You want a secret value. Secrets are write-only and are never returned.',
    returns: '`name`, `primaryDomain`, `settings`, `secretsSet` (booleans), `mail`, `xaiOauth`.', example: {},
  }),
  m({
    name: 'update_settings', action: 'manage_settings', path: '/manage/settings/update', input: I.updateSettings,
    run: (ctx, agent, input) => updateSettings(ctx, actorOf(agent), input.patch),
    summary: 'Change site settings: name, public domain, title pattern, tracking, SEO, AI, mail.',
    what: 'Applies a partial settings change, the same as the Settings screens. `primaryDomain` is the public domain. A change that affects public pages queues a site rebuild.',
    use: 'The person asked to change the site name, domain, tracking ids, indexing, robots.txt, AI or mail settings.', not: 'Secrets (use write_secret), the AI personality (update_soul), agent alerts (set_agent_alerts).',
    effect: 'LIVE. Saved at once; a rebuild is queued if public pages change.', returns: 'The settings as get_settings returns them, plus `rebuilding`.',
    hint: HINT_SECURITY, example: { patch: { seo: { allowIndexing: true } }, reason: 'The owner asked to let search engines index the site.' },
  }),
  m({
    name: 'write_secret', action: 'manage_settings', path: '/manage/secrets', input: I.writeSecret,
    run: (ctx, agent, input) => writeSecret(ctx, actorOf(agent), input.name, input.value),
    summary: 'Store an API key or secret (write-only). It can never be read back.',
    what: 'Stores ai_api_key, cloudflare_token or google_oauth_client_secret, encrypted. The value is not returned, logged or audited; only the name is audited.',
    use: 'The person gave you a key and asked you to save it.', not: 'You want to read a secret. That is not possible, by design.',
    effect: 'LIVE. The secret is replaced at once.', returns: '`{ ok: true }`.', hint: HINT_SECRET, example: { name: 'cloudflare_token', value: '<the key the person gave you>', reason: 'The owner asked to connect Cloudflare cache purging.' },
  }),
  m({
    name: 'update_soul', action: 'manage_settings', path: '/soul', input: z.object({ text: z.string().meta({ description: 'The full personality text, comments included. Comments are notes for people and are not counted. The assistant sees at most 48,000 characters; the raw text can be at most 200,000.', examples: ['Be warm and brief. Use British spelling.'] }), reason }).strict(),
    run: (ctx, agent, input) => { const v = saveSoul(ctx, actorOf(agent), input.text); return { stripped_length: v.strippedLength, limit: v.limit, is_default: v.isDefault } },
    summary: 'Change the AI personality (tone of voice) the builder assistant uses.',
    what: 'Saves new personality text, the same as Settings, AI personality. It applies at once to the builder assistant and is read by agents as `get_site.personality`.',
    use: 'The person asked to change how the assistant sounds.', not: 'You want to change permissions or any other setting.',
    effect: 'LIVE. Saved at once.', returns: '`stripped_length`, `limit`, `is_default`.', hint: ' Not enforced, just good practice: show the person the new text before saving.',
    example: { text: 'Be warm and brief. Use British spelling.', reason: 'The owner asked for a warmer, shorter voice.' },
    errors: { validation_failed: 'The text is over the limit. The message names the count and the limit.' },
  }),
  m({
    name: 'set_agent_alerts', action: 'manage_settings', path: '/manage/agent-alerts', input: I.setAgentAlerts,
    run: (ctx, agent, input) => { const v = setWebhook(ctx, actorOf(agent), { url: input.url, events: input.events, ...(input.secret !== undefined ? { secret: input.secret } : {}) }); return { ...v, url: redactUrl(v.url) } },
    summary: 'Set where agent alerts (published, blocked, paused) are sent.',
    what: 'Saves the alert address, the events to send and, write-only, the signing secret. The returned address is shortened.',
    use: 'The person asked to be alerted when agents publish, are blocked or are paused.', not: 'You want to pause agents (set_agents_paused).',
    effect: 'LIVE. Saved at once.', returns: '`url` (shortened), `events`, `secretSet`.', hint: HINT_SECRET,
    example: { url: 'https://hooks.example.org/agents', events: ['published', 'blocked'], reason: 'The owner wants alerts in their chat.' },
  }),
  m({
    name: 'send_test_email', action: 'manage_settings', path: '/manage/mail/test', input: I.sendTestEmail,
    run: (ctx, agent, input) => sendTestEmail(ctx, actorOf(agent), input.to),
    summary: 'Send a test email through the site\'s mail setup.',
    what: 'Sends a short test message to the owner (or the address given) to confirm mail works.',
    use: 'The person wants to check that mail is connected.', not: 'You want to email someone about anything else. This sends only the fixed test message.',
    effect: 'Sends one email now.', returns: '`sent`, `to`.', example: { reason: 'The owner asked to check that mail works.' },
  }),
  m({
    name: 'test_ai_connection', action: 'manage_settings', path: '/manage/ai/test', input: withReason,
    run: (ctx, agent) => { need(agent, 'settings.manage', 'manage settings'); return testAiConnection(ctx) },
    summary: 'Check that the AI provider settings work.',
    what: 'Makes one small request to the configured AI provider and reports the model and token counts.',
    use: 'The person changed AI settings or a key and wants to check them.', not: 'You want to change the AI settings (update_settings, write_secret).',
    effect: 'Makes one small, billable AI request.', returns: '`ok`, `model`, `reply`, `tokensIn`, `tokensOut`.', example: { reason: 'The owner just added the AI key.' },
  }),
  m({
    name: 'start_google_mail_connect', action: 'manage_settings', path: '/manage/mail/google/start', input: withReason,
    run: (ctx, agent) => startGoogleConnect(ctx, actorOf(agent)),
    summary: 'Start connecting Google Workspace for mail. Returns a sign-in link for a person to open.',
    what: 'Returns the Google sign-in address. A person must open it and approve in their browser; the connection completes there.',
    use: 'The person wants mail sent through their Google account.', not: 'Google client id or secret are not set yet (update_settings, write_secret first).',
    effect: 'Nothing changes until a person completes the sign-in.', returns: '`url` for the person to open.', example: { reason: 'The owner asked to connect Google mail.' },
  }),
  m({
    name: 'disconnect_google_mail', action: 'manage_settings', path: '/manage/mail/google/disconnect', input: withReason,
    run: (ctx, agent) => { disconnectGoogle(ctx, actorOf(agent)); return { ok: true } },
    summary: 'Disconnect the Google Workspace mail connection.',
    what: 'Deletes the stored Google connection. Mail stops until someone connects again.',
    use: 'The person asked to disconnect Google mail.', not: 'You only want to change the from address (update_settings).',
    effect: 'LIVE. The connection is removed at once.', returns: '`{ ok: true }`.', hint: HINT_DESTRUCTIVE, example: { reason: 'The owner is changing mail provider.' },
  }),
  m({
    name: 'disconnect_xai_login', action: 'manage_settings', path: '/manage/ai/xai/disconnect', input: withReason,
    run: (ctx, agent) => disconnectXaiOauth(ctx, actorOf(agent)),
    summary: 'Disconnect the xAI sign-in used by the builder assistant.',
    what: 'Revokes and deletes the stored xAI sign-in. The assistant stops working until someone signs in again.',
    use: 'The person asked to disconnect xAI.', not: 'You only want to change the model (update_settings).',
    effect: 'LIVE. The sign-in is removed at once.', returns: '`{ ok: true }`.', hint: HINT_DESTRUCTIVE, example: { reason: 'The owner asked to disconnect xAI.' },
  }),
  // ------------------------------------------------------------------ users
  m({
    name: 'list_users', action: 'manage_users', read: true, path: '/manage/users', input: I.listUsers,
    run: (ctx, agent) => listUsers(ctx, actorOf(agent)),
    summary: 'List the people who can sign in, with their role and status.',
    what: 'Returns id, email, name, role, operator flag, status and last sign-in for every user of this site.',
    use: 'Before inviting or changing someone.', not: 'You want page content or agent tokens (list_tokens).',
    returns: '`items` (id, email, name, role, isOperator, status, lastLoginAt).', example: {},
  }),
  m({
    name: 'invite_user', action: 'manage_users', path: '/manage/users/invite', input: I.inviteUser,
    run: (ctx, agent, input) => inviteAndNotify(ctx, actorOf(agent), { email: input.email, name: input.name, role: input.role, isOperator: input.is_operator, active: input.active }),
    summary: 'Invite a person and give them a role. They get an invite email, or with `active: true` are active at once.',
    what: 'Creates the account and emails the invite link (not with `active: true`). Roles: publisher, editor, admin or none (operators only). Only an operator owner can set the operator flag.',
    use: 'The person asked to add someone to the site.', not: 'You want to change an existing user (update_user).',
    effect: 'LIVE. The account exists at once and an email is queued.', returns: '`user` (id, email, name, role, status).', hint: HINT_SECURITY,
    example: { email: 'sam@example.org', name: 'Sam Lee', role: 'editor', reason: 'The owner asked to add Sam as an editor.' },
  }),
  m({
    name: 'update_user', action: 'manage_users', path: '/manage/users/update', input: I.updateUser,
    run: (ctx, agent, input) => { updateUser(ctx, actorOf(agent), input.user_id, { role: input.role, isOperator: input.is_operator, status: input.status }); return { ok: true } },
    summary: 'Change a user\'s role, operator flag or active status.',
    what: 'Changes the role, deactivates or reactivates a person. A deactivated person is signed out everywhere. Only an operator owner can change the operator flag. You cannot remove your own owner\'s admin access.',
    use: 'The person asked to change what someone can do, or to remove their access.', not: 'You want to invite someone new (invite_user).',
    effect: 'LIVE. Applies at once.', returns: '`{ ok: true }`.', hint: HINT_SECURITY, example: { user_id: 'usr_01K...', role: 'editor', reason: 'The owner asked to promote Sam.' },
  }),
  // ------------------------------------------------------------------ agent tokens
  m({
    name: 'list_tokens', action: 'manage_tokens', read: true, path: '/manage/tokens', input: none,
    run: (ctx, agent) => ({ tokens: listAgentTokens(ctx, actorOf(agent)).map((t) => ({ ...t, this_token: t.id === agent.token.id })) }),
    summary: 'List the agent tokens: name, access, rules, status. Never the secrets.',
    what: 'Returns every agent token with its owner, access level, deny rules, limits, status and last use. Secrets and hashes are never shown.',
    use: 'Before changing or revoking a token.', not: 'You want your own permissions (get_site).',
    returns: '`tokens` (id, name, prefix, access, status, rules, limits, expiresAt, lastUsedAt, this_token).', example: {},
  }),
  m({
    name: 'update_token', action: 'manage_tokens', path: '/manage/tokens/update', input: I.updateToken,
    run: (ctx, agent, i) => updateAgentToken(ctx, actorOf(agent), i.token_id, { name: i.name, access: i.access, rules: i.rules, expiresAt: i.expires_at, ipAllow: i.ip_allow, limits: i.limits, status: i.status }),
    summary: 'Change another agent token: name, access, deny rules, limits, expiry, pause or resume.',
    what: 'Edits a token the same way Settings, Agents does. You cannot change your own access, rules, limits, expiry or address list (that would undo the owner\'s limits), but you can pause yourself.',
    use: 'The person asked to narrow, widen, rename, pause or resume a token.', not: 'You want to change your own limits. Ask the person to do it in Settings, Agents.',
    effect: 'LIVE. Applies at once.', returns: 'The token summary.', hint: HINT_SECURITY, example: { token_id: 'agt_01K...', status: 'paused', reason: 'The owner asked to pause the drafting token.' },
  }),
  m({
    name: 'create_token', action: 'manage_tokens', path: '/manage/tokens/create', input: I.createToken,
    run: (ctx, agent, i) =>
      createAgentToken(ctx, actorOf(agent), {
        name: i.name,
        access: i.access,
        rules: [],
        expiresAt: i.expires_in_days === null ? null : new Date(ctx.now().getTime() + i.expires_in_days * 86_400_000).toISOString(),
        ...(i.owner_user_id ? { ownerUserId: i.owner_user_id } : {}),
      }),
    summary: 'Make an agent token for a user (or your own owner). Returns the secret once.',
    what: `Acts as its owner with the owner's role. Never wider than you: owner's role at most yours, your deny rules and address list carry over, and it expires no later than you. Narrow it after with update_token.`,
    use: 'The person asked for a token for themselves, a colleague or another AI.', not: 'You want a new secret for an existing token (rotate_token).',
    effect: 'LIVE. Works at once.', returns: '`token` (summary) and `secret` (shown once).',
    hint: ' Hand the secret over once; do not repeat it.',
    example: { name: 'Sam\'s AI', owner_user_id: 'usr_01K...', expires_in_days: 90, reason: 'The owner asked for a token for Sam\'s assistant.' },
  }),
  m({
    name: 'rotate_token', action: 'manage_tokens', path: '/manage/tokens/rotate', input: I.rotateToken,
    run: (ctx, agent, input) => regenerateAgentToken(ctx, actorOf(agent), input.token_id),
    summary: 'Give a token a new secret. The old secret stops at once. Returns the new one once.',
    what: 'Everything else about the token stays. Rotating your own ends this connection.',
    use: 'The person asked to rotate a token, or its secret leaked.', not: 'You want to cut a token off for good (revoke_token).',
    effect: 'LIVE. The old secret stops at once.', returns: '`token` (summary) and `secret` (shown once).',
    example: { token_id: 'agt_01K...', reason: 'The owner thinks the old secret leaked.' },
  }),
  m({
    name: 'revoke_token', action: 'manage_tokens', path: '/manage/tokens/revoke', input: I.revokeToken,
    run: (ctx, agent, input) => revokeAgentToken(ctx, actorOf(agent), input.token_id),
    summary: 'Revoke an agent token for good. Revoking your own ends this connection.',
    what: 'Marks the token revoked. It stops working at once and cannot be restored; make a new one with create_token or in Settings, Agents.',
    use: 'The person asked to cut off a token.', not: 'You only want a pause (update_token with status "paused").',
    effect: 'LIVE. The token stops working at once.', returns: 'The token summary.', hint: HINT_DESTRUCTIVE, example: { token_id: 'agt_01K...', reason: 'The owner lost the laptop that held this token.' },
  }),
  m({
    name: 'set_agents_paused', action: 'manage_tokens', path: '/manage/agents/pause', input: I.setAgentsPaused,
    run: (ctx, agent, input) => setAgentsPaused(ctx, actorOf(agent), input.paused),
    summary: 'Pause or resume every agent token at once (the kill switch).',
    what: 'While paused, every token is refused, this one included. Only a person can resume (in Settings, Agents), because a paused token cannot call anything.',
    use: 'The person asked to stop all agent access.', not: 'You only want to stop one token (update_token).',
    effect: 'LIVE. Applies at once.', returns: '`{ paused }`.', hint: HINT_SECURITY, example: { paused: true, reason: 'The owner asked to stop all agents.' },
  }),
  // ------------------------------------------------------------------ brand and site-wide CSS
  m({
    name: 'get_brand', action: 'manage_brand', read: true, path: '/manage/brand', input: I.getBrand,
    run: (ctx, agent) => { need(agent, 'page.read', 'read the brand'); const b = getBrand(ctx); return { revision: b.revision, doc: b.doc, checks: b.checks, state: b.pack.workflowState, has_unpublished_changes: b.pack.draftVersionId !== b.pack.publishedVersionId } },
    summary: 'Read the brand draft: colours, fonts, logo, theme and site-wide CSS.',
    what: 'Returns the draft brand document (including `customCss`, the site-wide CSS), its revision, contrast checks and whether it has unpublished changes.',
    use: 'Before changing the look of the whole site.', not: 'You want one section\'s CSS (set_block_css).',
    returns: '`revision`, `doc`, `checks`, `state`, `has_unpublished_changes`.', example: {},
  }),
  m({
    name: 'edit_brand', action: 'manage_brand', path: '/manage/brand/edit', input: I.editBrand,
    run: (ctx, agent, input) => {
      need(agent, 'brand.edit', 'change the brand')
      const cur = getBrand(ctx)
      const doc = merge(cur.doc as unknown as Record<string, unknown>, input.set, input.unset)
      const out = editBrand(ctx, actorOf(agent), cur.revision, doc)
      return { revision: out.revision, doc: out.doc, warnings: out.warnings, next_steps: 'This is a DRAFT. Call publish_brand to put it live.' }
    },
    summary: 'Change the brand draft: colours, fonts, logo, theme, site-wide CSS.',
    what: 'Merges `set` over the draft brand at the top level and removes `unset` keys, then validates it the same way the builder does. Site-wide CSS is `customCss` and needs the same right as editing the brand (`brand.edit`). `theme` picks a built-in design layer (`default` or `showcase`, the look of showcase.skewstone.com); customCss loads after it. Nothing is live until publish_brand.',
    use: 'The person asked to change colours, fonts, the look or site-wide CSS.', not: 'You want it live straight away (follow with publish_brand).',
    effect: 'Saves a DRAFT brand. Nothing on the live site changes until publish_brand.', returns: '`revision`, `doc`, `warnings`, `next_steps`.',
    example: { set: { customCss: '.site-footer { padding-block: 3rem; }' }, reason: 'The owner asked for more space in the footer.' },
  }),
  m({
    name: 'publish_brand', action: 'manage_brand', path: '/manage/brand/publish', input: I.publishBrand,
    run: (ctx, agent, input) => { need(agent, 'brand.edit', 'change the brand'); return publishLimited(ctx, agent, () => publishBrand(ctx, actorOf(agent), { note: input.note ?? `Published by agent "${agent.token.name}" for its owner.` })) },
    summary: 'Publish the brand draft, putting the new look live.',
    what: 'Runs the same publish as the Publish button on the brand screen, as the token owner. The site rebuilds in about a minute.',
    use: 'The person confirmed the brand draft should go live.', not: 'There is no draft (edit_brand first).',
    effect: 'LIVE. The whole site changes look after the rebuild.', returns: '`publishId`, `summary`, `warnings`.', hint: ' Not enforced, just good practice: preview and let the person confirm before publishing a look change.',
    example: { reason: 'The owner approved the new colours.' },
  }),
  m({
    name: 'list_brand_versions', action: 'manage_brand', read: true, path: '/manage/brand/versions', input: none,
    run: (ctx, agent) => { need(agent, 'brand.edit', 'change the brand'); return { items: listBrandVersions(ctx) } },
    summary: 'List earlier saved versions of the brand.',
    what: 'Returns the saved and published brand versions, newest first.', use: 'The person asks what changed in the brand and when.', not: 'You want the current draft (get_brand).',
    returns: '`items` (id, number, kind, summary, createdAt).', example: {},
  }),
  // ------------------------------------------------------------------ page types
  m({
    name: 'get_page_type', action: 'manage_brand', read: true, path: '/manage/page-types/get', input: z.object(I.pageTypeRef).strict(),
    run: (ctx, agent, input) => { need(agent, 'template.read', 'read page types'); const row = pickTemplate(ctx, input); const t = getTemplate(ctx, row.id); return { id: row.id, key: row.key, revision: t.revision, doc: t.doc } },
    summary: 'Read a page type\'s rules: which sections it allows, requires and orders.',
    what: 'Returns the draft rules for one page type (a template), with its revision.', use: 'Before editing or copying a page type.', not: 'You only need the list of keys (list_page_types).',
    returns: '`id`, `key`, `revision`, `doc`.', example: { key: 'campaign' },
  }),
  m({
    name: 'define_page_type', action: 'manage_brand', path: '/manage/page-types/create', input: z.object({ key: z.string().trim().max(40).meta({ description: 'A short key like "campaign": letters, numbers and hyphens, starting with a letter.' }), rules: templateRulesSchema.meta({ description: 'The rules; copy the shape from get_page_type.' }), reason }).strict(),
    run: (ctx, agent, input) => createTemplateDraft(ctx, actorOf(agent), { key: input.key, rules: input.rules }),
    summary: 'Create a new page type (template) as a draft.',
    what: 'Creates a page type with its rules. Not live until make_page_type_live.', use: 'The person wants a new kind of page with its own allowed sections.', not: 'You want to change an existing one (update_page_type).',
    effect: 'Saves a DRAFT page type. Nothing is live until make_page_type_live.', returns: '`id`, `key`, `label`.', example: { key: 'event', rules: { label: 'Event', allowedBlocks: ['Hero', 'RichText'] }, reason: 'The owner asked for an event page type.' },
  }),
  m({
    name: 'update_page_type', action: 'manage_brand', path: '/manage/page-types/update', input: z.object({ ...I.pageTypeRef, set: z.record(z.string(), z.unknown()).optional().meta({ description: 'Rule fields to set, merged over the draft at the top level.' }), unset: z.array(z.string().max(40)).max(20).optional(), reason }).strict(),
    run: (ctx, agent, input) => { need(agent, 'template.edit', 'change page types'); const row = pickTemplate(ctx, input); const cur = getTemplate(ctx, row.id); return editTemplate(ctx, actorOf(agent), row.id, cur.revision, merge(cur.doc as unknown as Record<string, unknown>, input.set, input.unset)) },
    summary: 'Change a page type\'s rules (draft).', what: 'Merges `set` over the draft rules and removes `unset` keys, validated like the builder. Not live until make_page_type_live.',
    use: 'The person asked to change which sections a page type allows or requires.', not: 'You want it live straight away (follow with make_page_type_live).',
    effect: 'Saves a DRAFT. Nothing is live until make_page_type_live.', returns: 'The new `revision` and `doc`.', example: { key: 'campaign', set: { label: 'Campaign page' }, reason: 'The owner asked to rename the type.' },
  }),
  m({
    name: 'make_page_type_live', action: 'manage_brand', path: '/manage/page-types/publish', input: z.object({ ...I.pageTypeRef, note, reason }).strict(),
    run: (ctx, agent, input) => { need(agent, 'template.edit', 'change page types'); const row = pickTemplate(ctx, input); return publishLimited(ctx, agent, () => publishTemplate(ctx, actorOf(agent), row.id, { note: input.note ?? `Published by agent "${agent.token.name}" for its owner.` })) },
    summary: 'Publish a page type draft.', what: 'Runs the same publish as the page type screen, as the token owner.',
    use: 'The person confirmed the page type draft should go live.', not: 'There is no draft.', effect: 'LIVE. The page type changes at once.', returns: '`publishId`, `summary`, `warnings`.',
    example: { key: 'campaign', reason: 'The owner approved the new rules.' },
  }),
  // ------------------------------------------------------------------ plugins
  m({
    name: 'list_plugins', action: 'manage_plugins', read: true, path: '/manage/plugins', input: I.listPlugins,
    run: (ctx, agent) => { need(agent, 'plugin.configure', 'see plugins'); return listPlugins(ctx, actorOf(agent)) },
    summary: 'List installed plugins, their trust label, settings, site CSS and any waiting proposals.',
    what: 'Returns installed plugins with status, permissions, outside origins they ask for and settings fields, plus old proposals waiting for a decision.', use: 'Before changing a plugin.', not: 'You want the plugin store (list_plugin_repository).',
    returns: '`plugins`, `proposals`, `leftovers`.', example: {},
  }),
  m({
    name: 'list_plugin_repository', action: 'manage_plugins', read: true, path: '/manage/plugins/repository', input: I.listRepo,
    run: async (_ctx, agent, input) => { need(agent, 'plugin.install', 'install plugins'); try { return await listRepository(input.repo_url) } catch (e) { return wantsRepo(e) } },
    summary: 'List the plugins offered by the official plugin repository.', what: 'Fetches the signed repository index and lists plugins and versions you can install.',
    use: 'The person asks what plugins are available.', not: 'You have a package of your own files (install_plugin).', returns: '`repo`, `plugins`.', example: {},
  }),
  m({
    name: 'scaffold_plugin', action: 'manage_plugins', read: true, method: 'POST', path: '/manage/plugins/scaffold',
    input: z.object({
      plugin_id: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/).meta({ description: 'New package id: a letter, then lowercase letters, numbers or hyphens.', examples: ['acme-note'] }),
      name: z.string().trim().min(1).max(60).optional().meta({ description: 'Display name.' }),
      block: z.string().regex(/^[A-Z][A-Za-z0-9]{0,39}$/).optional().meta({ description: 'Block type, capitalised. Default Note.' }),
      label: z.string().trim().min(1).max(40).optional().meta({ description: 'Add-panel label.' }),
      category: z.enum(SCAFFOLD_CATEGORIES).optional().meta({ description: 'Add-panel category. Default Text.' }),
      heading: z.string().trim().min(1).max(24).optional().meta({ description: 'Optional Add-panel heading of its own.' }),
      description: z.string().trim().max(200).optional().meta({ description: 'One line for people and agents.' }),
    }).strict(),
    run: (_ctx, agent, input) => {
      need(agent, 'plugin.install', 'make plugins')
      return { files: scaffoldPlugin({ id: input.plugin_id, name: input.name, block: input.block, label: input.label, category: input.category, heading: input.heading, description: input.description }) }
    },
    summary: 'Start a new plugin: returns the files of a minimal, valid package.',
    what: 'Same files as npx create-skewstone-plugin. Saves nothing.',
    use: 'No installed or repository plugin does what is wanted.', not: 'One already does.',
    returns: '`files` (path to text). Edit, validate_plugin, then install_plugin.', example: { plugin_id: 'acme-note', block: 'Note', category: 'Text' },
  }),
  m({
    name: 'validate_plugin', action: 'manage_plugins', read: true, method: 'POST', path: '/manage/plugins/validate', input: z.object({ files: I.installPlugin.shape.files }).strict(),
    run: async (_ctx, agent, input) => {
      need(agent, 'plugin.install', 'make plugins')
      const files = Object.fromEntries(Object.entries(input.files).filter(([path]) => path !== 'README.md'))
      const checked = checkPluginFiles(files)
      if (!checked.ok) return { ok: false, issues: checked.issues }
      try {
        const prepared = await preparePluginArchive(packFiles(files), null)
        return { ok: true, pluginId: prepared.manifest.id, version: prepared.manifest.version, blocks: prepared.manifest.blocks.map((b) => `${prepared.manifest.id}/${b.type}`), trust: 'self' }
      } catch (error) {
        if (error instanceof AppError) return { ok: false, issues: error.fields?.length ? error.fields : [{ path: '', message: error.message }] }
        throw error
      }
    },
    summary: 'Check plugin files without installing them.',
    what: 'The checks and test render install runs. Saves nothing; never signs.',
    use: 'After scaffold_plugin or an edit.', not: 'Installing now (install_plugin checks too).',
    returns: '`ok`, then `issues` or `pluginId`, `version`, `blocks`.', example: { files: { 'plugin.json': '{"id":"acme-note"}', 'note.html': '<p>Hi</p>' } },
  }),
  m({
    name: 'install_plugin', action: 'manage_plugins', path: '/manage/plugins/install', input: I.installPlugin,
    run: (ctx, agent, input) => installPluginArchive(ctx, actorOf(agent), packFiles(input.files), null, { trustScripts: input.trust_scripts, confirmOrigins: input.confirm_origins }),
    summary: 'Install a declarative plugin from text files, as a self-installed plugin.',
    what: 'Packs the files and installs them the same way Settings, Plugins does (it checks the manifest and test-renders every block). Marked "Self-installed". A self-installed package that ships scripts returns needs_trust until trust_scripts is true. With the site default, the installer confirms external addresses with confirm_origins instead of waiting for an operator. When that setting is off, a plugin that asks for outside origins still waits for an operator (pending_owner).',
    use: 'The person gave you a plugin\'s files and asked you to install it.', not: 'The package has files other than json, html, css, svg, js, or more than 32 text files or 512 KiB. A person uploads that in Settings, Plugins.',
    effect: 'LIVE. The plugin is installed and, unless it needs an operator, turned on. Its sections are allowed on every page type straight away (no update_page_type needed); a page type with unpublished changes is skipped and listed.', returns: '`status` (enabled, needs_trust, needs_origin_confirm or pending_owner), `pluginId`, `version`, `pageTypes` (`allowed` keys, `skipped` with reasons) when enabled.',
    hint: HINT_SECURITY, example: { files: { 'plugin.json': '{"id":"acme-note"}', 'note.html': '<section>Hello</section>' }, reason: 'The owner asked for a note section.' },
  }),
  m({
    name: 'install_plugin_from_repository', action: 'manage_plugins', path: '/manage/plugins/install-from-repository', input: I.installFromRepo,
    run: async (ctx, agent, input) => { try { return await installFromRepository(ctx, actorOf(agent), { id: input.plugin_id, version: input.version, repoUrl: input.repo_url, trustScripts: input.trust_scripts, confirmOrigins: input.confirm_origins }) } catch (e) { return wantsRepo(e) } },
    summary: 'Install a plugin from the signed plugin repository.', what: 'Downloads, verifies the signature and installs the named version, the same as the Install button. Official packages do not need trust_scripts. With the site default, confirm_origins lets the installer allow external addresses. When that setting is off, those packages wait for an operator.',
    use: 'The person chose a plugin from list_plugin_repository.', not: 'You have your own files (install_plugin).', effect: 'LIVE. The plugin is installed, and its sections are allowed on every page type straight away (new sections only on an upgrade).', returns: '`status` (enabled, needs_trust, needs_origin_confirm or pending_owner), `pluginId`, `version`, `pageTypes` (`allowed`, `skipped`) when enabled.',
    hint: HINT_SECURITY, example: { plugin_id: 'faq-accordion', version: '1.0.0', reason: 'The owner chose the FAQ plugin.' },
  }),
  m({
    name: 'set_plugin_enabled', action: 'manage_plugins', path: '/manage/plugins/enabled', input: z.object({ plugin_id: I.pluginRef, enabled: z.boolean(), reason }).strict(),
    run: (ctx, agent, input) => (input.enabled ? enablePlugin(ctx, actorOf(agent), input.plugin_id) : disablePlugin(ctx, actorOf(agent), input.plugin_id)),
    summary: 'Turn a plugin on or off.', what: 'Enables or disables an installed plugin. Pages using its sections are rebuilt.',
    use: 'The person asked to switch a plugin on or off.', not: 'You want to remove it (remove_plugin).', effect: 'LIVE. Public pages are rebuilt.', returns: '`status`, `pluginId`, `version`.',
    example: { plugin_id: 'faq-accordion', enabled: false, reason: 'The owner asked to switch it off.' },
  }),
  m({
    name: 'remove_plugin', action: 'manage_plugins', path: '/manage/plugins/remove', input: z.object({ plugin_id: I.pluginRef, reason }).strict(),
    run: (ctx, agent, input) => uninstallPlugin(ctx, actorOf(agent), input.plugin_id),
    summary: 'Uninstall a plugin. Its stored settings are kept until removed.', what: 'Uninstalls the plugin. Sections that use it stay in drafts but stop rendering.',
    use: 'The person asked to remove a plugin.', not: 'You only want it off for now (set_plugin_enabled).', effect: 'LIVE. The plugin is removed.', returns: 'The result of the uninstall.', hint: HINT_DESTRUCTIVE,
    example: { plugin_id: 'faq-accordion', reason: 'The owner no longer uses it.' },
  }),
  m({
    name: 'save_plugin_settings', action: 'manage_plugins', path: '/manage/plugins/settings', input: z.object({ plugin_id: I.pluginRef, settings: z.record(z.string(), z.unknown()).meta({ description: 'Setting values by key, as listed in list_plugins.' }), reason }).strict(),
    run: (ctx, agent, input) => savePluginSettings(ctx, actorOf(agent), input.plugin_id, input.settings),
    summary: 'Save a plugin\'s settings.', what: 'Validates and saves setting values for one plugin. Public pages that use it are rebuilt.',
    use: 'The person asked to change a plugin setting.', not: 'The setting is not in list_plugins for that plugin.', effect: 'LIVE. Public pages are rebuilt.', returns: 'The saved settings.',
    example: { plugin_id: 'acme-note', settings: { greeting: 'Hello' }, reason: 'The owner asked to change the greeting.' },
  }),
  m({
    name: 'set_plugin_css', action: 'manage_plugins', path: '/manage/plugins/css', input: z.object({ plugin_id: I.pluginRef, css: z.string().max(64 * 1024).meta({ description: 'CSS the site keeps on top of the plugin package\'s own, scoped to its blocks. An empty string clears it.' }), reason }).strict(),
    run: (ctx, agent, input) => savePluginCss(ctx, actorOf(agent), input.plugin_id, input.css),
    summary: 'Save the site\'s own CSS for a plugin\'s blocks.', what: 'Validates and saves CSS kept on top of the package\'s own CSS, scoped to the plugin\'s blocks, as Settings, Plugins does. Editors and up (the same right as plugin settings). Public pages that use it are rebuilt.',
    use: 'The person asked to restyle a plugin section across the site.', not: 'You want CSS on one section of one page (set_block_css).', effect: 'LIVE. Public pages are rebuilt.', returns: 'The saved CSS.',
    example: { plugin_id: 'acme-note', css: '.note { padding: 2rem; }', reason: 'The owner asked for more space around the note.' },
  }),
  m({
    name: 'set_component_style', action: 'manage_brand', path: '/manage/components/style',
    input: z.object({
      type: z.string().min(1).max(64).meta({ description: 'Section type from list_components, core or plugin.', examples: ['Quote'] }),
      css: z.string().max(16384).optional().meta({ description: 'CSS for every section of this type. Empty clears it.' }),
      defaults: z.record(z.string(), z.unknown()).optional().meta({ description: 'Default props for new sections of this type; {} clears.' }),
      reason,
    }).strict(),
    run: (ctx, agent, input) => saveComponentSettings(ctx, actorOf(agent), input.type, { css: input.css, defaults: input.defaults }),
    summary: 'Style a section type site-wide, or set its defaults for new sections.',
    what: 'As the Sections screen. CSS is checked and scoped to the type. Defaults must pass its schema; existing sections keep their props.',
    use: 'Restyle all sections of a type.', not: 'One section (set_block_css).', effect: 'LIVE when CSS changes: public pages are rebuilt.', returns: 'Saved `css`, `defaults`, `rebuilding`.',
    example: { type: 'Quote', css: 'blockquote { font-style: italic; }', reason: 'The owner asked for italic quotes.' },
  }),
  m({
    name: 'remove_plugin_data', action: 'manage_plugins', path: '/manage/plugins/remove-data', input: z.object({ plugin_id: I.pluginRef, confirm: z.string().meta({ description: 'The exact phrase "remove plugin data".' }), reason }).strict(),
    run: (ctx, agent, input) => removePluginData(ctx, actorOf(agent), input.plugin_id, input.confirm),
    summary: 'Delete the leftover data of an uninstalled plugin.', what: 'Permanently deletes the stored settings of a plugin that is no longer installed. Needs the confirm phrase.',
    use: 'The person asked to clear a removed plugin\'s data.', not: 'The plugin is still installed.', effect: 'LIVE. The data is deleted for good.', returns: 'The result.', hint: HINT_DESTRUCTIVE,
    example: { plugin_id: 'acme-note', confirm: 'remove plugin data', reason: 'The owner asked to clear it.' },
  }),
  m({
    name: 'decide_plugin', action: 'manage_plugins', path: '/manage/plugins/decide', input: z.object({ id: ident('A proposal id (pplp_…) or an installed plugin id waiting for an operator.', 'acme-note'), decision: z.enum(['approve', 'reject']), reason }).strict(),
    run: async (ctx, agent, input) => (input.decision === 'approve' ? approvePlugin(ctx, actorOf(agent), input.id) : rejectPluginProposal(ctx, actorOf(agent), input.id)),
    summary: 'Approve or reject a waiting plugin: an old proposal, or a plugin that asks for outside origins.',
    what: 'Approving installs an old proposal, or turns on a plugin waiting for an operator (that needs an operator owner). Rejecting applies to proposals.',
    use: 'list_plugins shows something waiting and the person said what to do.', not: 'Nothing is waiting.', effect: 'LIVE. The plugin is installed or turned on.', returns: 'The result.', hint: HINT_SECURITY,
    example: { id: 'acme-note', decision: 'approve', reason: 'The owner reviewed the outside origins.' },
  }),
  // ------------------------------------------------------------------ redirects and embeds
  m({
    name: 'list_redirects', action: 'manage_redirects', read: true, path: '/manage/redirects', input: none,
    run: (ctx, agent) => { need(agent, 'redirect.manage', 'manage redirects'); return { items: listRedirects(ctx) } },
    summary: 'List the site\'s redirects.', what: 'Returns every redirect: from, to and status code.', use: 'Before adding or removing a redirect.', not: 'You want to take a page offline (unpublish_page can add one).',
    returns: '`items`.', example: {},
  }),
  m({
    name: 'create_redirect', action: 'manage_redirects', path: '/manage/redirects/create', input: I.createRedirect,
    run: (ctx, agent, i) => createRedirect(ctx, actorOf(agent), { fromPath: i.from_path, toPath: i.to_path, statusCode: i.status_code }),
    summary: 'Add a redirect from an old address to a new one.', what: 'Creates a 301 (default) or 302 redirect. Loops and the home page are refused.',
    use: 'The person moved or removed a page and wants the old address to forward.', not: 'The address is still a live page.', effect: 'LIVE. The redirect works after the next rebuild.', returns: 'The redirect.',
    example: { from_path: '/old', to_path: '/new', reason: 'The owner renamed the page.' },
  }),
  m({
    name: 'delete_redirect', action: 'manage_redirects', path: '/manage/redirects/delete', input: z.object({ redirect_id: ident('The redirect id from list_redirects.', 'rdr_01K...'), reason }).strict(),
    run: (ctx, agent, input) => deleteRedirect(ctx, actorOf(agent), input.redirect_id),
    summary: 'Delete a redirect.', what: 'Removes the redirect; the old address then 404s unless a page uses it.', use: 'The person asked to remove a redirect.', not: 'You want to change where it goes (delete and create again).',
    effect: 'LIVE. Applies after the next rebuild.', returns: 'The result.', hint: HINT_DELETE_REDIRECT(), example: { redirect_id: 'rdr_01K...', reason: 'The owner asked to remove it.' },
  }),
  m({
    name: 'list_embeds', action: 'manage_redirects', read: true, path: '/manage/embeds', input: none,
    run: (ctx, agent) => { need(agent, 'embed.read', 'read embeds'); return { items: listEmbeds(ctx) } },
    summary: 'List registered donation forms and embeds.', what: 'Returns each registered embed with its provider, name and config.', use: 'Before adding a donation form to a page (you need its id).', not: 'You want section types (list_components).',
    returns: '`items`.', example: {},
  }),
  m({
    name: 'create_embed', action: 'manage_redirects', path: '/manage/embeds/create', input: I.createEmbed,
    run: (ctx, agent, input) => createEmbed(ctx, actorOf(agent), input),
    summary: 'Register a donation form or embed (Virtuous, YouTube, Tally, Google Forms).', what: 'Registers an embed so sections can use it. The provider must be allowed in settings.',
    use: 'The person gave you a form or video id to register.', not: 'It is already registered (list_embeds).', effect: 'LIVE. It becomes available to sections; pages change only when edited and published.', returns: 'The embed.',
    hint: HINT_SECURITY, example: { provider: 'tally', name: 'Volunteer form', config: { formId: 'abc123' }, reason: 'The owner asked to add the volunteer form.' },
  }),
  // ------------------------------------------------------------------ pages and media
  m({
    name: 'delete_page', action: 'manage_pages', path: '/manage/pages/delete', input: z.object({ ...pageRef, reason }).strict(),
    run: (ctx, agent, input) => { const p = resolvePage(ctx, input); binPage(ctx, actorOf(agent), p.id); return { ok: true, page_id: p.id, note: 'The page is in the bin and can be restored with restore_deleted_page.' } },
    summary: 'Move a page to the bin (taking it offline if it was live).', what: 'Bins the page. It can be restored later with restore_deleted_page.', use: 'The person asked to delete a page.', not: 'You only want it offline (unpublish_page).',
    effect: 'LIVE. A live page goes offline after the rebuild.', returns: '`ok`, `page_id`.', hint: HINT_DESTRUCTIVE, example: { path: '/old-event', reason: 'The owner asked to delete the old event page.' },
  }),
  m({
    name: 'list_deleted_pages', action: 'manage_pages', read: true, path: '/manage/pages/deleted', input: none,
    run: (ctx, agent) => { need(agent, 'page.restoreFromBin', 'see the bin'); return { items: listBin(ctx) } },
    summary: 'List pages in the bin.', what: 'Returns binned pages, newest first.', use: 'The person wants a deleted page back.', not: 'You want live pages (list_pages).', returns: '`items`.', example: {},
  }),
  m({
    name: 'restore_deleted_page', action: 'manage_pages', path: '/manage/pages/restore', input: z.object({ page_id: ident('The page id from list_deleted_pages.', 'pg_01K...'), reason }).strict(),
    run: (ctx, agent, input) => restoreFromBin(ctx, actorOf(agent), input.page_id),
    summary: 'Bring a page back from the bin as a draft.', what: 'Restores the page as a draft; if its address is taken it returns with "-restored" on the address.', use: 'The person asked to undelete a page.', not: 'The page was never deleted.',
    effect: 'Restores a DRAFT page. It is not live until published.', returns: 'The restored page.', example: { page_id: 'pg_01K...', reason: 'The owner asked to restore it.' },
  }),
  m({
    name: 'unpublish_page', action: 'manage_pages', path: '/manage/pages/unpublish', input: z.object({ ...pageRef, redirect_to: z.string().max(300).nullable().optional().meta({ description: 'Optionally forward the old address here.' }), reason }).strict(),
    run: (ctx, agent, input) => { const p = resolvePage(ctx, input); return unpublishPage(ctx, actorOf(agent), p.id, input.redirect_to ?? null, `Unpublished by agent "${agent.token.name}" for its owner.`) },
    summary: 'Take a live page offline, optionally forwarding its address.', what: 'The page stays as a draft. Optionally adds a redirect.', use: 'The person asked to take a page down but keep it.', not: 'You want to delete it (delete_page).',
    effect: 'LIVE. The page goes offline after the rebuild.', returns: 'The result.', hint: HINT_DESTRUCTIVE, example: { path: '/summer-sale', reason: 'The sale is over.' },
  }),
  m({
    name: 'list_page_versions', action: 'manage_pages', read: true, path: '/manage/pages/versions', input: z.object({ ...pageRef }).strict(),
    run: (ctx, agent, input) => { need(agent, 'page.read', 'read pages'); return { items: listVersions(ctx, resolvePage(ctx, input).id) } },
    summary: 'List the saved versions of a page.', what: 'Returns the page\'s versions, marking the live one and the draft.', use: 'The person wants to see or go back to an older version.', not: 'You want the current content (get_page).', returns: '`items`.', example: { path: '/about' },
  }),
  m({
    name: 'restore_page_version', action: 'manage_pages', path: '/manage/pages/restore-version', input: z.object({ ...pageRef, version_id: I.pageVersion, reason }).strict(),
    run: (ctx, agent, input) => restoreVersion(ctx, actorOf(agent), resolvePage(ctx, input).id, input.version_id),
    summary: 'Restore an older version of a page as the new draft.', what: 'Copies the old version over the draft. Publish it with a change or the page screen.', use: 'The person asked to go back to an earlier version.', not: 'You want to undo an agent change (undo_change).',
    effect: 'Saves a DRAFT. Not live until published.', returns: 'The result.', example: { path: '/about', version_id: 'ver_01K...', reason: 'The owner preferred the old wording.' },
  }),
  m({
    name: 'delete_media', action: 'manage_media', path: '/manage/media/delete', input: z.object({ media_id: I.mediaRef, reason }).strict(),
    run: (ctx, agent, input) => { binMedia(ctx, actorOf(agent), input.media_id); return { ok: true } },
    summary: 'Move a photo to the media bin.', what: 'Bins the photo; the library no longer offers it.', use: 'The person asked to delete a photo.', not: 'You only want to fix its alt text (set_alt_text).',
    effect: 'LIVE. The photo leaves the library at once.', returns: '`{ ok: true }`.', hint: HINT_DESTRUCTIVE, example: { media_id: 'med_01K...', reason: 'The owner asked to delete it.' },
  }),
  // ------------------------------------------------------------------ site parts, releases, audit, memory
  m({
    name: 'add_site_part', action: 'manage_pages', path: '/manage/site-parts/add', input: I.createSitePart,
    run: (ctx, agent, input) => addSitePart(ctx, actorOf(agent), { kind: input.kind, label: input.label }),
    summary: 'Add a new menu or top banner (a draft until edited and published).', what: 'Creates an extra menu or banner part to edit with the menu and banner tools.', use: 'The person wants a second menu or a banner that does not exist yet.', not: 'It already exists (edit it).',
    effect: 'Saves a DRAFT part. Not live until a change that uses it is published.', returns: '`id`, `key`.', example: { kind: 'banner', label: 'Appeal banner', reason: 'The owner wants a banner.' },
  }),
  m({
    name: 'list_releases', action: 'rollback_site', read: true, path: '/manage/releases', input: none,
    run: (ctx, agent) => { need(agent, 'release.read', 'see releases'); return { items: listReleases(ctx) } },
    summary: 'List recent site releases (what has been live).', what: 'Returns the last 50 releases with state and time.', use: 'Before rolling the site back.', not: 'You want one page\'s history (list_page_versions).', returns: '`items`.', example: {},
  }),
  m({
    name: 'rollback_site', action: 'rollback_site', path: '/manage/releases/rollback', input: z.object({ release_id: ident('The release id from list_releases.', 'rel_01K...'), reason }).strict(),
    run: async (ctx, agent, input) => rollbackSite(ctx, actorOf(agent), input.release_id, input.reason),
    summary: 'Roll the whole live site back to an earlier release.', what: 'Switches the live site to the chosen earlier release at once. Every page goes back, not only one.',
    use: 'Something broke across the site and the person asked for an emergency rollback.', not: 'One page is wrong (restore_page_version or undo_change).', effect: 'LIVE. The whole site changes at once.', returns: 'The new release.',
    hint: HINT_DESTRUCTIVE, example: { release_id: 'rel_01K...', reason: 'The owner asked to roll back after a broken publish.' },
  }),
  m({
    name: 'read_audit_log', action: 'read_audit', read: true, path: '/manage/audit', input: I.audit,
    run: (ctx, agent, input) => listAudit(ctx, actorOf(agent), { page: input.page ?? 1, pageSize: input.page_size ?? 25, targetType: input.target_type, targetId: input.target_id, actorId: input.actor_id }),
    summary: 'Read the audit log: who changed what, and whether a person, the assistant or a token did.',
    what: 'Returns audit events newest first. Events made by an agent carry the token name in `details.agent`.', use: 'The person asks who changed something.', not: 'You want a page\'s content history (list_page_versions).',
    returns: '`items`, `page`, `pageSize`, `total`.', example: { target_type: 'page', page_size: 10 },
  }),
  m({
    name: 'list_memory', action: 'manage_memory', read: true, path: '/manage/memory', input: none,
    run: (ctx, agent) => ({ items: listMemory(ctx, actorOf(agent)) }),
    summary: 'List the assistant\'s saved memory (site and the owner\'s own).', what: 'Returns the short notes the builder assistant keeps about this site and its owner.', use: 'The person asks what the assistant remembers.', not: 'You want the personality (get_site).', returns: '`items`.', example: {},
  }),
  m({
    name: 'add_memory', action: 'manage_memory', path: '/manage/memory/add', input: I.addMemory,
    run: (ctx, agent, input) => ({ entry: addMemory(ctx, actorOf(agent), { scope: input.scope, text: input.text }) }),
    summary: 'Save a short note in the assistant\'s memory.', what: 'Saves a note of up to 300 characters. Site notes need an admin owner.', use: 'The person asked you to remember something for the assistant.', not: 'It is a personality instruction (update_soul).',
    effect: 'LIVE. Saved at once; the assistant reads it from now on.', returns: '`entry`.', example: { scope: 'site', text: 'We say "supporters", not "donors".', reason: 'The owner asked to remember this.' },
  }),
  m({
    name: 'delete_memory', action: 'manage_memory', path: '/manage/memory/delete', input: z.object({ memory_id: ident('The id from list_memory.', 'mem_01K...'), reason }).strict(),
    run: (ctx, agent, input) => { deleteMemory(ctx, actorOf(agent), input.memory_id); return { ok: true } },
    summary: 'Delete a memory note.', what: 'Removes one saved note.', use: 'The person asked to forget something.', not: 'You want to change it (delete and add again).', effect: 'LIVE. Removed at once.', returns: '`{ ok: true }`.', example: { memory_id: 'mem_01K...', reason: 'The owner asked to forget it.' },
  }),
  // ------------------------------------------------------------------ operator
  m({
    name: 'get_system_status', action: 'operator', read: true, path: '/manage/system', input: none,
    run: async (ctx, agent) => {
      need(agent, 'system.read', 'read system status (operators only)')
      const { dbPath } = await import('../../utils/state')
      const { dirname } = await import('node:path')
      const path = dbPath()
      return systemStatus(ctx, { version: process.env.npm_package_version ?? 'unknown', dbPath: path, dataDir: path === ':memory:' ? '.' : dirname(path) })
    },
    summary: 'Operator only: server version, disk, database, last publish, last backup and job queue.', what: 'The same status the operator screen shows.', use: 'The owner is an operator and asks how the server is doing.', not: 'The owner is not an operator (it refuses).',
    returns: 'Version, disk, database size, last release and backup, job queue.', example: {},
  }),
  m({
    name: 'list_backups', action: 'manage_backups', read: true, path: '/manage/backups', input: none,
    run: (ctx, agent) => listBackups(ctx, actorOf(agent)),
    summary: 'Backup settings, recent backup runs and the stored backup folders.', what: 'Returns the backup folder and encryption setting, the last runs (ok, failed or skipped, with the reason) and the backup folders on disk, newest first.', use: 'The person asks when the last backup ran or whether it worked.', not: 'You want to restore one: restoring is an offline command (npm run backup -- restore) for people too.',
    returns: '`settings`, `runs`, `banner`, `stored`.', example: {},
  }),
  m({
    name: 'create_backup', action: 'manage_backups', path: '/manage/backups/create', input: withReason,
    run: (ctx, agent) => startBackup(ctx, actorOf(agent)),
    summary: 'Start a backup now.', what: 'Queues a backup job; use get_job to follow it.', use: 'The person asked for a backup before a risky change.', not: 'A backup just ran (list_backups).', effect: 'Queues an install-wide backup to the backup folder (encrypted if that is turned on). Nothing on the site changes.', returns: '`jobId`.', example: { reason: 'The owner wants a backup before the rebrand.' },
  }),
  m({
    name: 'get_job', action: 'manage_backups', read: true, path: '/manage/job', input: I.jobId,
    run: (ctx, agent, input) => jobStatus(ctx, actorOf(agent), input.job_id),
    summary: 'Check a background job (a backup, a publish, an email).', what: 'Returns the state of a job you started or, for admins and operators, any job. Status only.', use: 'A tool returned a job id and you want to know if it finished.', not: 'You have no job id.',
    returns: '`id`, `kind`, `state`, `attempts`, `lastError`, `runAt`, `finishedAt`.', example: { job_id: 'job_01K...' },
  }),
]

function HINT_DELETE_REDIRECT(): string {
  return ' Not enforced, just good practice: say which address will stop forwarding and let the person confirm.'
}

