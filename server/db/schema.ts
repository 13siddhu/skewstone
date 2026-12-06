// Database schema (SQLite via Drizzle). Portable on purpose: text ids, ISO 8601 text timestamps,
// JSON as text, so a Postgres schema can follow later. See docs/13-data-model.md and ADR 0009.
import { sql } from 'drizzle-orm'
import { blob, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { ComponentGlass } from '../../shared/glass'

const id = () => text('id').primaryKey()
const siteId = () => text('site_id').notNull().references(() => sites.id)
const createdAt = () => text('created_at').notNull()
const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>()
const bool = (name: string) => integer(name, { mode: 'boolean' })

export const sites = sqliteTable('sites', {
  id: id(),
  name: text('name').notNull(),
  primaryDomain: text('primary_domain'),
  defaultLocale: text('default_locale').notNull().default('en'),
  settings: json<Record<string, unknown>>('settings').notNull().default(sql`'{}'`),
  createdAt: createdAt(),
})

export const users = sqliteTable(
  'users',
  {
    id: id(),
    siteId: siteId(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    status: text('status', { enum: ['invited', 'active', 'deactivated'] }).notNull(),
    passwordHash: text('password_hash'),
    /** AES-256-GCM ciphertext of the TOTP blob, or null when two-factor sign-in is off. */
    totp: text('totp'),
    createdAt: createdAt(),
    lastLoginAt: text('last_login_at'),
  },
  (t) => [uniqueIndex('users_site_email').on(t.siteId, t.email)],
)

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(), // SHA-256 of the raw token, hex
  siteId: siteId(),
  userId: text('user_id').notNull().references(() => users.id),
  createdAt: createdAt(),
  lastSeenAt: text('last_seen_at').notNull(),
  expiresAt: text('expires_at').notNull(),
})

export const authTokens = sqliteTable('auth_tokens', {
  id: text('id').primaryKey(), // SHA-256 of the raw token, hex
  siteId: siteId(),
  userId: text('user_id').notNull().references(() => users.id),
  purpose: text('purpose', { enum: ['invite', 'reset'] }).notNull(),
  createdAt: createdAt(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
})

const workflowState = () => text('workflow_state', { enum: ['draft', 'in_review', 'approved', 'published', 'unpublished'] }).notNull().default('draft')
const heads = () => ({
  draftVersionId: text('draft_version_id'),
  publishedVersionId: text('published_version_id'),
  draftRevision: integer('draft_revision').notNull().default(0),
  workflowState: workflowState(),
  wasUnpublished: bool('was_unpublished').notNull().default(false),
})

export const pages = sqliteTable(
  'pages',
  {
    id: id(),
    siteId: siteId(),
    parentId: text('parent_id'),
    slug: text('slug').notNull(),
    path: text('path').notNull(),
    publishedPath: text('published_path'),
    locale: text('locale').notNull().default('en'),
    template: text('template').notNull(),
    title: text('title').notNull(),
    isSystem: bool('is_system').notNull().default(false),
    ...heads(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
  },
  (t) => [index('pages_site_path').on(t.siteId, t.locale, t.path), index('pages_site_state').on(t.siteId, t.workflowState)],
)

export const siteParts = sqliteTable(
  'site_parts',
  {
    id: id(),
    siteId: siteId(),
    kind: text('kind', { enum: ['header', 'footer', 'menu', 'banner'] }).notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    ...heads(),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('site_parts_site_kind_key').on(t.siteId, t.kind, t.key)],
)

export const templates = sqliteTable(
  'templates',
  {
    id: id(),
    siteId: siteId(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    ...heads(),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('templates_site_key').on(t.siteId, t.key)],
)

export const brandPacks = sqliteTable('brand_packs', {
  id: id(),
  siteId: siteId(),
  ...heads(),
  createdAt: createdAt(),
  updatedAt: text('updated_at').notNull(),
})

export const TARGET_TYPES = ['page', 'site_part', 'template', 'brand'] as const
export type VersionTargetType = (typeof TARGET_TYPES)[number]

export const versions = sqliteTable(
  'versions',
  {
    id: id(),
    siteId: siteId(),
    targetType: text('target_type', { enum: TARGET_TYPES }).notNull(),
    targetId: text('target_id').notNull(),
    number: integer('number').notNull(),
    doc: json<Record<string, unknown>>('doc').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    kind: text('kind', { enum: ['autosave', 'ai', 'checkpoint', 'submitted', 'published', 'restored', 'created'] }).notNull(),
    /** "user:<id>" or "ai:<sessionId>", used for autosave coalescing. */
    actorKey: text('actor_key').notNull(),
    authorId: text('author_id').notNull(),
    aiSessionId: text('ai_session_id'),
    summary: text('summary'),
    sealed: bool('sealed').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('versions_target_number').on(t.targetType, t.targetId, t.number)],
)

export const draftOps = sqliteTable(
  'draft_ops',
  {
    id: id(),
    siteId: siteId(),
    targetType: text('target_type', { enum: TARGET_TYPES }).notNull(),
    targetId: text('target_id').notNull(),
    revision: integer('revision').notNull(),
    actorKey: text('actor_key').notNull(),
    userId: text('user_id').notNull(),
    aiSessionId: text('ai_session_id'),
    op: json<Record<string, unknown>>('op').notNull(),
    inverse: json<Record<string, unknown>>('inverse').notNull(),
    touches: json<string[]>('touches').notNull(),
    undoOf: text('undo_of'),
    undoneAt: text('undone_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('draft_ops_target_revision').on(t.targetType, t.targetId, t.revision)],
)

export const reviews = sqliteTable(
  'reviews',
  {
    id: id(),
    siteId: siteId(),
    targetType: text('target_type', { enum: TARGET_TYPES }).notNull(),
    targetId: text('target_id').notNull(),
    versionId: text('version_id').notNull(),
    state: text('state', { enum: ['pending', 'sent_back', 'withdrawn', 'approved', 'published', 'failed'] }).notNull(),
    note: text('note'),
    changeSummary: text('change_summary'),
    submittedBy: text('submitted_by').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: text('decided_at'),
    decisionComment: text('decision_comment'),
    overrideReason: text('override_reason'),
    selfApproved: bool('self_approved').notNull().default(false),
    jobId: text('job_id'),
    createdAt: createdAt(),
  },
  (t) => [index('reviews_site_state').on(t.siteId, t.state)],
)

export const reviewComments = sqliteTable('review_comments', {
  id: id(),
  siteId: siteId(),
  reviewId: text('review_id').notNull().references(() => reviews.id),
  blockId: text('block_id'),
  authorId: text('author_id').notNull(),
  body: text('body').notNull(),
  createdAt: createdAt(),
})

export const media = sqliteTable('media', {
  id: id(),
  siteId: siteId(),
  kind: text('kind', { enum: ['image', 'video', 'svg', 'document', 'font'] }).notNull(),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull(),
  width: integer('width'),
  height: integer('height'),
  sha256: text('sha256').notNull(),
  alt: text('alt'),
  decorative: bool('decorative').notNull().default(false),
  focalX: integer('focal_x'),
  focalY: integer('focal_y'),
  placeholder: text('placeholder'),
  dominantColor: text('dominant_color'),
  status: text('status', { enum: ['processing', 'ready', 'failed'] }).notNull(),
  uploadedBy: text('uploaded_by').notNull(),
  createdAt: createdAt(),
  deletedAt: text('deleted_at'),
})

export const mediaCrops = sqliteTable('media_crops', {
  id: id(),
  siteId: siteId(),
  mediaId: text('media_id').notNull().references(() => media.id),
  ratio: text('ratio').notNull(), // for example "16:9"
  breakpoint: text('breakpoint').notNull().default('all'),
  x: integer('x').notNull(),
  y: integer('y').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  approvedBy: text('approved_by').notNull(),
  approvedAt: text('approved_at').notNull(),
})

export const embeds = sqliteTable('embeds', {
  id: id(),
  siteId: siteId(),
  provider: text('provider').notNull(), // for example "virtuous", "youtube", "tally"
  name: text('name').notNull(),
  config: json<Record<string, unknown>>('config').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: createdAt(),
  archivedAt: text('archived_at'),
})

export const redirects = sqliteTable(
  'redirects',
  {
    id: id(),
    siteId: siteId(),
    fromPath: text('from_path').notNull(),
    toPath: text('to_path').notNull(),
    statusCode: integer('status_code').notNull().default(301),
    source: text('source', { enum: ['manual', 'slug_change', 'unpublish'] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('redirects_site_from').on(t.siteId, t.fromPath)],
)

export interface ReleaseManifest {
  pages: Record<string, { versionId: string; path: string; linkedPageIds?: string[] }>
  siteParts: Record<string, string>
  brandVersionId: string | null
  /** Live page-type versions. Missing on releases made before this field existed. */
  templates?: Record<string, string>
  theme: string
  bundleId: string
  /** Set when plugins are enabled. Missing means no plugins, not a mismatch with older manifests. */
  pluginBundleId?: string
  /**
   * The site's settings and CSS for each enabled plugin (plugin_settings) this release was rendered with, pinned like
   * brandVersionId so a rollback restores them. Missing on releases made before this field existed.
   */
  pluginSettings?: Record<string, PinnedPluginSettings>
  /** The site's CSS per section type (component_settings) this release was rendered with. Missing before this field. */
  componentCss?: Record<string, string>
  /** Glass settings per section type (component_settings.glass) this release was rendered with (ADR 0027). */
  componentGlass?: Record<string, ComponentGlass>
  /** The site's glass toggle when this release was made, put back on rollback (ADR 0027). Missing before this field. */
  glass?: { enabled: boolean }
}

export interface PinnedPluginSettings {
  doc: Record<string, unknown>
  css: string | null
}

export const releases = sqliteTable('releases', {
  id: id(),
  siteId: siteId(),
  kind: text('kind', { enum: ['publish', 'rollback', 'full_render'] }).notNull(),
  state: text('state', { enum: ['building', 'live', 'failed', 'superseded'] }).notNull(),
  manifest: json<ReleaseManifest>('manifest').notNull(),
  createdBy: text('created_by').notNull(),
  reviewId: text('review_id'),
  rolledBackTo: text('rolled_back_to'),
  reason: text('reason'),
  selfApproved: bool('self_approved').notNull().default(false),
  error: text('error'),
  createdAt: createdAt(),
  finishedAt: text('finished_at'),
})

export const JOB_KINDS = ['publish', 'render_preview', 'media_renditions', 'run_checks', 'send_email', 'backup', 'purge_cache', 'bin_cleanup', 'agent_webhook', 'agent_media_import'] as const
export type JobKind = (typeof JOB_KINDS)[number]

export const jobs = sqliteTable(
  'jobs',
  {
    id: id(),
    siteId: siteId(),
    kind: text('kind', { enum: JOB_KINDS }).notNull(),
    lane: text('lane', { enum: ['publish', 'media', 'light'] }).notNull(),
    payload: json<Record<string, unknown>>('payload').notNull(),
    state: text('state', { enum: ['queued', 'running', 'done', 'failed'] }).notNull(),
    runAt: text('run_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(4),
    leaseUntil: text('lease_until'),
    lastError: text('last_error'),
    result: json<Record<string, unknown>>('result'),
    createdBy: text('created_by'),
    createdAt: createdAt(),
    finishedAt: text('finished_at'),
  },
  (t) => [index('jobs_lane_state_run_at').on(t.lane, t.state, t.runAt)],
)

export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: id(),
    siteId: siteId(),
    at: text('at').notNull(),
    actorType: text('actor_type', { enum: ['user', 'ai', 'system', 'agent'] }).notNull(),
    actorId: text('actor_id'),
    aiSessionId: text('ai_session_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    details: json<Record<string, unknown>>('details'),
  },
  (t) => [index('audit_site_at').on(t.siteId, t.at)],
)

export const aiSessions = sqliteTable('ai_sessions', {
  id: id(),
  siteId: siteId(),
  userId: text('user_id').notNull().references(() => users.id),
  taskType: text('task_type', { enum: ['new_page', 'page_edit', 'template', 'brand_design', 'alt_text'] }).notNull(),
  targetType: text('target_type', { enum: ['page', 'template', 'brand', 'media'] }).notNull(),
  targetId: text('target_id').notNull(),
  state: text('state', { enum: ['active', 'parked', 'ended'] }).notNull(),
  model: text('model'),
  tokensIn: integer('tokens_in').notNull().default(0),
  tokensOut: integer('tokens_out').notNull().default(0),
  costMicros: integer('cost_micros').notNull().default(0),
  createdAt: createdAt(),
  endedAt: text('ended_at'),
})

export const aiMessages = sqliteTable('ai_messages', {
  id: id(),
  siteId: siteId(),
  sessionId: text('session_id').notNull().references(() => aiSessions.id),
  role: text('role', { enum: ['user', 'assistant', 'tool'] }).notNull(),
  content: json<Record<string, unknown>>('content').notNull(),
  createdAt: createdAt(),
})

export const memoryEntries = sqliteTable('memory_entries', {
  id: id(),
  siteId: siteId(),
  scope: text('scope', { enum: ['site', 'user'] }).notNull(),
  userId: text('user_id'),
  text: text('text').notNull(),
  state: text('state', { enum: ['proposed', 'active'] }).notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: createdAt(),
})

export const notifications = sqliteTable('notifications', {
  id: id(),
  siteId: siteId(),
  userId: text('user_id').notNull().references(() => users.id),
  kind: text('kind').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  message: text('message').notNull(),
  readAt: text('read_at'),
  createdAt: createdAt(),
})

export const secrets = sqliteTable(
  'secrets',
  {
    id: id(),
    siteId: siteId(),
    name: text('name').notNull(),
    ciphertext: text('ciphertext').notNull(), // base64: iv (12) + tag (16) + data, AES-256-GCM
    updatedBy: text('updated_by').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('secrets_site_name').on(t.siteId, t.name)],
)

/** One-time Google OAuth state. The nonce is stored here and deleted when the callback runs, so the signed state cannot be replayed. */
export const oauthStates = sqliteTable(
  'oauth_states',
  {
    nonce: text('nonce').primaryKey(),
    siteId: siteId(),
    userId: text('user_id').notNull(),
    purpose: text('purpose').notNull(),
    createdAt: createdAt(),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => [index('oauth_states_expires_at').on(t.expiresAt)],
)

export const pageBriefs = sqliteTable(
  'page_briefs',
  {
    id: id(),
    siteId: siteId(),
    userId: text('user_id').notNull().references(() => users.id),
    sessionId: text('session_id').references(() => aiSessions.id),
    state: text('state', { enum: ['interviewing', 'planned', 'built'] }).notNull(),
    prompt: text('prompt').notNull(),
    answers: json<unknown[]>('answers').notNull(),
    plan: json<Record<string, unknown> | null>('plan'),
    pageId: text('page_id'),
    templateId: text('template_id'),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull(),
  },
  (tb) => [index('page_briefs_site_user').on(tb.siteId, tb.userId)],
)


export const AGENT_CHANGE_STATUSES = ['open', 'publishing', 'published', 'discarded', 'undone', 'failed'] as const
export type AgentChangeStatus = (typeof AGENT_CHANGE_STATUSES)[number]

/** A token an outside agent (Claude, ChatGPT, a script) signs in with. The secret is stored only as a SHA-256 hash. See ADR 0018. */
export const agentTokens = sqliteTable(
  'agent_tokens',
  {
    id: id(),
    siteId: siteId(),
    ownerUserId: text('owner_user_id').notNull().references(() => users.id),
    name: text('name').notNull(),
    secretHash: text('secret_hash').notNull(),
    /** First characters of the secret, so a person can tell tokens apart. Not enough to use it. */
    prefix: text('prefix').notNull(),
    access: text('access', { enum: ['read', 'draft'] }).notNull(),
    rules: json<unknown[]>('rules').notNull(),
    alwaysAllowUntil: text('always_allow_until'),
    /** Always-allow with no end date. Set only with the site name and the admin's password, cleared by switching it off or revoking the token. */
    alwaysAllowPermanent: bool('always_allow_permanent').notNull().default(false),
    limits: json<Record<string, number>>('limits'),
    ipAllow: json<string[]>('ip_allow'),
    status: text('status', { enum: ['active', 'paused', 'revoked'] }).notNull(),
    pausedReason: text('paused_reason'),
    expiresAt: text('expires_at'),
    createdAt: createdAt(),
    createdBy: text('created_by').notNull(),
    lastUsedAt: text('last_used_at'),
    lastUsedIp: text('last_used_ip'),
    revokedAt: text('revoked_at'),
  },
  (t) => [uniqueIndex('agent_tokens_secret_hash').on(t.secretHash), index('agent_tokens_site').on(t.siteId)],
)

/** One agent change: a titled set of draft edits across pages and site parts, with the rule decision and the way back. */
export const agentChanges = sqliteTable(
  'agent_changes',
  {
    id: id(),
    siteId: siteId(),
    tokenId: text('token_id').notNull().references(() => agentTokens.id),
    ownerUserId: text('owner_user_id').notNull(),
    title: text('title').notNull(),
    /** The agent's own stated reason. Skewstone cannot see the chat, so this is the agent's words, not proof of what a person asked. */
    reason: text('reason').notNull(),
    status: text('status', { enum: AGENT_CHANGE_STATUSES }).notNull(),
    targets: json<unknown[]>('targets').notNull(),
    decision: json<Record<string, unknown>>('decision'),
    undoOf: text('undo_of'),
    createdAt: createdAt(),
    updatedAt: text('updated_at').notNull(),
    appliedAt: text('applied_at'),
    publishedAt: text('published_at'),
  },
  (t) => [index('agent_changes_site_created').on(t.siteId, t.createdAt), index('agent_changes_token_status').on(t.tokenId, t.status)],
)

export const SOUL_PROPOSAL_STATUSES = ['pending', 'approved', 'rejected', 'superseded', 'withdrawn'] as const
export type SoulProposalStatus = (typeof SOUL_PROPOSAL_STATUSES)[number]

/**
 * A proposed AI personality waiting for a person. Not a publishable change: nothing a token can do
 * applies it. At most one pending row per token.
 */
export const agentSoulProposals = sqliteTable(
  'agent_soul_proposals',
  {
    id: id(),
    siteId: siteId(),
    tokenId: text('token_id').notNull().references(() => agentTokens.id),
    /** Token name at proposal time, so the admin still sees who asked if the token is renamed. */
    agentLabel: text('agent_label').notNull(),
    /** Raw personality text, comments included. */
    text: text('text').notNull(),
    /** SHA-256 of the stored soul when the proposal was made. Null when the site was on the shipped default. */
    baseHash: text('base_hash'),
    reason: text('reason').notNull(),
    status: text('status', { enum: SOUL_PROPOSAL_STATUSES }).notNull(),
    createdAt: createdAt(),
    decidedBy: text('decided_by').references(() => users.id),
    decidedAt: text('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [
    index('agent_soul_proposals_site_created').on(t.siteId, t.createdAt),
    uniqueIndex('agent_soul_proposals_one_pending').on(t.siteId, t.tokenId).where(sql`${t.status} = 'pending'`),
  ],
)

/** Calls and rule violations per token, for limits that survive a restart. Old rows are pruned. */
export const agentCalls = sqliteTable(
  'agent_calls',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tokenId: text('token_id').notNull(),
    kind: text('kind', { enum: ['read', 'write', 'publish', 'violation'] }).notNull(),
    at: text('at').notNull(),
  },
  (t) => [index('agent_calls_token_kind_at').on(t.tokenId, t.kind, t.at)],
)

export const PLUGIN_TRUST = ['official', 'self'] as const
export type PluginTrust = (typeof PLUGIN_TRUST)[number]
export const PLUGIN_STATUSES = ['enabled', 'disabled', 'pending_owner'] as const
export type PluginStatus = (typeof PLUGIN_STATUSES)[number]
export const PLUGIN_PROPOSAL_STATUSES = ['pending', 'approved', 'rejected'] as const
export type PluginProposalStatus = (typeof PLUGIN_PROPOSAL_STATUSES)[number]

/** One installed plugin per site. pending_owner keeps the files but is not in the block registry. */
export const plugins = sqliteTable(
  'plugins',
  {
    id: id(),
    siteId: siteId(),
    pluginId: text('plugin_id').notNull(),
    name: text('name').notNull(),
    version: text('version').notNull(),
    coreRange: text('core_range').notNull(),
    contentHash: text('content_hash').notNull(),
    trust: text('trust', { enum: PLUGIN_TRUST }).notNull(),
    signingKeyId: text('signing_key_id'),
    status: text('status', { enum: PLUGIN_STATUSES }).notNull(),
    statusMessage: text('status_message'),
    manifestJson: json<Record<string, unknown>>('manifest_json').notNull(),
    permissionsJson: json<string[]>('permissions_json').notNull(),
    cspJson: json<Record<string, string[]>>('csp_json').notNull(),
    installedBy: text('installed_by').notNull().references(() => users.id),
    installedAt: text('installed_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('plugins_site_plugin').on(t.siteId, t.pluginId), index('plugins_site_status').on(t.siteId, t.status)],
)

export const pluginFiles = sqliteTable(
  'plugin_files',
  {
    id: id(),
    siteId: siteId(),
    pluginId: text('plugin_id').notNull(),
    path: text('path').notNull(),
    sha256: text('sha256').notNull(),
    size: integer('size').notNull(),
    bytes: blob('bytes', { mode: 'buffer' }).notNull(),
  },
  (t) => [uniqueIndex('plugin_files_site_plugin_path').on(t.siteId, t.pluginId, t.path)],
)

export const pluginSettings = sqliteTable(
  'plugin_settings',
  {
    siteId: text('site_id').notNull().references(() => sites.id),
    pluginId: text('plugin_id').notNull(),
    doc: json<Record<string, unknown>>('doc').notNull(),
    /** CSS the site keeps on top of the package's own (migration 0009). Editors and up change it, like settings. */
    css: text('css'),
    updatedAt: text('updated_at').notNull(),
    updatedBy: text('updated_by').notNull().references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.pluginId] })],
)

/**
 * The site's own settings for one section type, core or plugin (Spencer, 3 Dec 2026): CSS scoped to every section of
 * that type, and default props for new placements only. Migration 0012.
 */
export const componentSettings = sqliteTable(
  'component_settings',
  {
    siteId: text('site_id').notNull().references(() => sites.id),
    type: text('type').notNull(),
    css: text('css'),
    defaults: json<Record<string, unknown>>('defaults').notNull(),
    /** Liquid Glass for this type: off and/or a tint (ADR 0027). Null: on, with the theme's colour. */
    glass: json<ComponentGlass>('glass'),
    updatedAt: text('updated_at').notNull(),
    updatedBy: text('updated_by').notNull().references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.type] })],
)

/** An agent proposal is not a plugin row until a person approves it. At most one pending row per plugin id. */
export const pluginProposals = sqliteTable(
  'plugin_proposals',
  {
    id: id(),
    siteId: siteId(),
    tokenId: text('token_id').notNull().references(() => agentTokens.id),
    agentLabel: text('agent_label').notNull(),
    status: text('status', { enum: PLUGIN_PROPOSAL_STATUSES }).notNull(),
    archive: blob('archive', { mode: 'buffer' }).notNull(),
    signature: blob('signature', { mode: 'buffer' }),
    contentHash: text('content_hash').notNull(),
    pluginId: text('plugin_id').notNull(),
    version: text('version').notNull(),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
    decidedBy: text('decided_by').references(() => users.id),
    decidedAt: text('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [
    index('plugin_proposals_site_created').on(t.siteId, t.createdAt),
    uniqueIndex('plugin_proposals_one_pending').on(t.siteId, t.pluginId).where(sql`${t.status} = 'pending'`),
  ],
)

export const PREVIEW_LINK_SUBJECTS = ['page', 'change'] as const
export type PreviewLinkSubject = (typeof PREVIEW_LINK_SUBJECTS)[number]

/** One pinned draft version a preview link shows. Version rows never change, so the link shows exactly what was shared. */
export interface PreviewLinkPin {
  type: 'page' | 'site_part'
  id: string
  versionId: string
  /** What was live when the link was made. If this moves, the draft has gone live (or been undone) and the link ends. */
  publishedVersionId: string | null
}

/**
 * A read-only link to pinned drafts, for someone with no builder sign-in (G12, docs/15-security.md#preview-links).
 * Only the SHA-256 of the secret is stored; the link itself is shown once.
 */
export const previewLinks = sqliteTable(
  'preview_links',
  {
    id: id(),
    siteId: siteId(),
    secretHash: text('secret_hash').notNull(),
    /** First characters of the secret, so people can tell links apart. Not enough to open one. */
    prefix: text('prefix').notNull(),
    subjectType: text('subject_type', { enum: PREVIEW_LINK_SUBJECTS }).notNull(),
    subjectId: text('subject_id').notNull(),
    pinned: json<PreviewLinkPin[]>('pinned').notNull(),
    label: text('label'),
    createdBy: text('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    revokedBy: text('revoked_by'),
    lastViewedAt: text('last_viewed_at'),
    viewCount: integer('view_count').notNull().default(0),
  },
  (t) => [uniqueIndex('preview_links_secret_hash').on(t.secretHash), index('preview_links_subject').on(t.siteId, t.subjectType, t.subjectId)],
)
