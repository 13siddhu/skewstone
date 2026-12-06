// Enable, disable, settings, uninstall, and proposal review. Install stays in install.ts.
import { and, eq } from 'drizzle-orm'
import type { BlockRegistry } from '../../../shared/blocks/registry'
import { hasPrefix } from '../../../shared/ids'
import { zodIssues, type FieldIssue } from '../../../shared/issues'
import type { PluginManifest, PluginOrigin } from '../../../shared/plugins/manifest'
import { compileObjectSchema } from '../../../shared/plugins/schema-subset'
import { decideTrust } from '../../../shared/plugins/signature'
import { CssRejected, cssIssueMessage, PLUGIN_CSS_PAGE_MAX_BYTES, sanitizeCss } from '../../../shared/css/sanitize'
import { can } from '../../../shared/roles'
import { pluginFiles, pluginProposals, pluginSettings, plugins } from '../../db/schema'
import { audit } from '../audit'
import { inTx, iso, type ActingAs, type ServiceCtx } from '../context'
import { AppError, forbidden, notFound } from '../errors'
import { queuePluginRebuild } from '../publish'
import { adminConfirmsPluginOrigins, installPluginArchive, type InstallResult } from './install'
import { allowPluginBlocksOnPageTypes } from './page-types'
import { officialKeys } from './official-keys'
import { applyPluginRegistry } from './load'
import { getPluginRuntime } from './runtime'

const CONFIRM_PHRASE = 'remove plugin data'

export type TrustLabel = 'Official' | 'Self-installed'

export interface PluginSettingField {
  key: string
  type: 'string' | 'number' | 'boolean' | 'enum'
  options?: string[]
  value: unknown
}

export interface PluginListItem {
  id: string
  pluginId: string
  name: string
  version: string
  trust: TrustLabel
  permissions: string[]
  origins: PluginOrigin[]
  /** Archive paths of same-origin scripts this package ships. Empty when there are none. */
  scripts: string[]
  status: 'enabled' | 'disabled' | 'pending_owner'
  settings: PluginSettingField[]
  /** Block types this plugin adds, as stored on pages ("plugin-id/Type"). */
  blockTypes: string[]
  /** The site's own CSS for this plugin's blocks, on top of the package's. Empty when there is none. */
  css: string
}

export interface PluginProposalItem {
  id: string
  agentLabel: string
  pluginId: string
  version: string
  trust: TrustLabel
  reason: string
}

type PluginRow = typeof plugins.$inferSelect

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function trustLabel(trust: 'official' | 'self'): TrustLabel {
  return trust === 'official' ? 'Official' : 'Self-installed'
}

function asManifest(row: PluginRow): PluginManifest {
  if (!isRecord(row.manifestJson)) {
    return {
      id: row.pluginId,
      name: row.name,
      version: row.version,
      sitebuilder: row.coreRange,
      permissions: row.permissionsJson as PluginManifest['permissions'],
      csp: { img: [], frame: [], script: [], connect: [], font: [] },
      scripts: [],
      blocks: [],
      head: [],
    }
  }
  return row.manifestJson as unknown as PluginManifest
}

function cspOf(manifest: PluginManifest): PluginManifest['csp'] {
  return {
    img: manifest.csp?.img ?? [],
    frame: manifest.csp?.frame ?? [],
    script: manifest.csp?.script ?? [],
    connect: manifest.csp?.connect ?? [],
    font: manifest.csp?.font ?? [],
  }
}

function originsOf(row: PluginRow): PluginOrigin[] {
  const manifest = asManifest(row)
  const csp = cspOf(manifest)
  const origins: PluginOrigin[] = []
  for (const directive of ['img', 'frame', 'script', 'connect', 'font'] as const) {
    for (const origin of csp[directive]) origins.push({ directive, origin })
  }
  for (const entry of manifest.head ?? []) {
    if (entry?.tag === 'link' && /^\{\{settings\.[A-Za-z][A-Za-z0-9]{0,31}\}\}$/.test(entry.href)) {
      origins.push({ directive: 'head', origin: entry.href })
    }
  }
  return origins
}

function assertLoaded(registry: BlockRegistry, manifest: PluginManifest): void {
  for (const block of manifest.blocks ?? []) {
    if (!registry.has(`${manifest.id}/${block.type}`)) {
      throw new AppError('validation_failed', 'This plugin could not be loaded.', [{ path: '(plugin)', message: 'This plugin could not be loaded.' }])
    }
  }
}

function findPlugin(ctx: ServiceCtx, id: string): PluginRow | undefined {
  const byRow = ctx.db.select().from(plugins).where(and(eq(plugins.siteId, ctx.siteId), eq(plugins.id, id))).get()
  if (byRow) return byRow
  return ctx.db.select().from(plugins).where(and(eq(plugins.siteId, ctx.siteId), eq(plugins.pluginId, id))).get()
}

function requirePlugin(ctx: ServiceCtx, id: string): PluginRow {
  const row = findPlugin(ctx, id)
  if (!row) throw notFound('That plugin')
  return row
}

function bytesOf(value: Buffer | Uint8Array | null | undefined): Buffer | null {
  if (!value) return null
  return Buffer.isBuffer(value) ? value : Buffer.from(value)
}

function signatureText(signature: Buffer | null): string | null {
  if (!signature || signature.length === 0) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(signature)
  } catch {
    return ''
  }
}

function proposalTrust(row: typeof pluginProposals.$inferSelect): TrustLabel {
  const verdict = decideTrust({
    signature: signatureText(bytesOf(row.signature)),
    contentHash: Buffer.from(row.contentHash, 'hex'),
    pluginId: row.pluginId,
    version: row.version,
    keys: officialKeys(),
  })
  return verdict.ok ? trustLabel(verdict.trust) : 'Self-installed'
}

function settingFields(manifest: PluginManifest, doc: Record<string, unknown>): PluginSettingField[] {
  if (!manifest.settings) return []
  const compiled = compileObjectSchema(manifest.settings, { path: 'settings', mode: 'settings' })
  if (!compiled.schema) return []
  const rawFields = isRecord(manifest.settings) && isRecord(manifest.settings.fields) ? manifest.settings.fields : {}
  const fields: PluginSettingField[] = []
  for (const field of compiled.settingsFields) {
    const node = rawFields[field.key]
    if (!isRecord(node)) continue
    const type = node.type
    if (type !== 'string' && type !== 'number' && type !== 'boolean' && type !== 'enum') continue
    const options = type === 'enum' && Array.isArray(node.options) ? node.options.filter((item): item is string => typeof item === 'string') : undefined
    const value = Object.prototype.hasOwnProperty.call(doc, field.key) ? doc[field.key] : field.hasDefault ? (field.defaultValue ?? null) : null
    fields.push({ key: field.key, type, ...(options ? { options } : {}), value })
  }
  return fields
}

function stringValues(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) stringValues(item, out)
  else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      out.push(key)
      stringValues(item, out)
    }
  }
  return out
}

/** Drop a submitted secret from a validation message. Field names stay when they are short. */
function scrubIssues(fields: FieldIssue[], submitted: unknown): FieldIssue[] {
  const needles = stringValues(submitted).filter((item) => item.length >= 12)
  return fields.map((field) => {
    const message = needles.some((item) => field.message.includes(item)) ? 'This value is not allowed.' : field.message
    const path = needles.some((item) => field.path.includes(item)) ? 'settings' : field.path
    return { path, message }
  })
}

/** Plugin code: install, approve or reject a proposal, turn on or off, uninstall, remove data. Admin only. */
function requireInstaller(actor: ActingAs): void {
  if (!can(actor, 'plugin.install')) throw forbidden()
}

/** A plugin's settings and site CSS. Editor and up, the same tier as page types. */
function requireConfigurer(actor: ActingAs): void {
  if (!can(actor, 'plugin.configure')) throw forbidden()
}

export function listPlugins(ctx: ServiceCtx, actor: ActingAs): { plugins: PluginListItem[]; proposals: PluginProposalItem[]; leftovers: { pluginId: string }[] } {
  requireConfigurer(actor)
  const installer = can(actor, 'plugin.install')
  const rows = ctx.db.select().from(plugins).where(eq(plugins.siteId, ctx.siteId)).all()
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.pluginId.localeCompare(b.pluginId))
  const saved = ctx.db.select().from(pluginSettings).where(eq(pluginSettings.siteId, ctx.siteId)).all()
  const docs = new Map(saved.map((row) => [row.pluginId, isRecord(row.doc) ? row.doc : {}]))
  const sheets = new Map(saved.map((row) => [row.pluginId, row.css ?? '']))
  const installed = new Set(rows.map((row) => row.pluginId))
  const proposals = ctx.db
    .select()
    .from(pluginProposals)
    .where(and(eq(pluginProposals.siteId, ctx.siteId), eq(pluginProposals.status, 'pending')))
    .all()
  proposals.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
  const leftovers = saved
    .filter((row) => !installed.has(row.pluginId))
    .map((row) => ({ pluginId: row.pluginId }))
    .sort((a, b) => a.pluginId.localeCompare(b.pluginId))
  return {
    plugins: rows.map((row) => ({
      id: row.id,
      pluginId: row.pluginId,
      name: row.name,
      version: row.version,
      trust: trustLabel(row.trust),
      permissions: row.permissionsJson,
      origins: originsOf(row),
      scripts: asManifest(row).scripts ?? [],
      status: row.status,
      settings: settingFields(asManifest(row), docs.get(row.pluginId) ?? {}),
      blockTypes: asManifest(row).blocks.map((block) => `${row.pluginId}/${block.type}`),
      css: sheets.get(row.pluginId) ?? '',
    })),
    // Proposals and left-behind data are install decisions: admin only.
    proposals: (installer ? proposals : []).map((row) => ({
      id: row.id,
      agentLabel: row.agentLabel,
      pluginId: row.pluginId,
      version: row.version,
      trust: proposalTrust(row),
      reason: row.reason,
    })),
    leftovers: installer ? leftovers : [],
  }
}

async function turnOn(ctx: ServiceCtx, actor: ActingAs, row: PluginRow, action: 'plugin.enabled' | 'plugin.approved') {
  const manifest = asManifest(row)
  inTx(ctx, () => {
    ctx.db.update(plugins).set({ status: 'enabled', statusMessage: null, updatedAt: iso(ctx) }).where(eq(plugins.id, row.id)).run()
    audit(ctx, actor, action, { type: 'plugin', id: row.id }, { pluginId: row.pluginId, version: row.version })
  })
  const registry = await applyPluginRegistry(ctx)
  assertLoaded(registry, manifest)
  // An approved plugin is switching on for the first time: allow its sections on every page type, as a normal install does.
  const pageTypes = action === 'plugin.approved' ? allowPluginBlocksOnPageTypes(ctx, actor, manifest.blocks.map((block) => `${row.pluginId}/${block.type}`)) : undefined
  const pageIds = queuePluginRebuild(ctx, actor)
  return { status: 'enabled' as const, id: row.id, pluginId: row.pluginId, version: row.version, pageIds, ...(pageTypes ? { pageTypes } : {}) }
}

export async function enablePlugin(ctx: ServiceCtx, actor: ActingAs, id: string) {
  requireInstaller(actor)
  const row = requirePlugin(ctx, id)
  if (row.status === 'enabled') throw new AppError('invalid_state', 'This plugin is already on.')
  // A plugin waiting for an owner stays operator-only. A disabled plugin that asks for addresses can be
  // turned back on by an admin when the site lets the installer confirm those addresses.
  if (row.status === 'pending_owner' && !actor.isOperator) throw forbidden()
  if (originsOf(row).length > 0 && !actor.isOperator && !adminConfirmsPluginOrigins(ctx)) throw forbidden()
  return turnOn(ctx, actor, row, 'plugin.enabled')
}

export async function disablePlugin(ctx: ServiceCtx, actor: ActingAs, id: string) {
  requireInstaller(actor)
  const row = requirePlugin(ctx, id)
  if (row.status === 'disabled') throw new AppError('invalid_state', 'This plugin is already off.')
  inTx(ctx, () => {
    ctx.db.update(plugins).set({ status: 'disabled', statusMessage: null, updatedAt: iso(ctx) }).where(eq(plugins.id, row.id)).run()
    audit(ctx, actor, 'plugin.disabled', { type: 'plugin', id: row.id }, { pluginId: row.pluginId, version: row.version })
  })
  await applyPluginRegistry(ctx)
  const pageIds = queuePluginRebuild(ctx, actor)
  return { status: 'disabled' as const, id: row.id, pluginId: row.pluginId, pageIds }
}

export async function uninstallPlugin(ctx: ServiceCtx, actor: ActingAs, id: string) {
  requireInstaller(actor)
  const row = requirePlugin(ctx, id)
  inTx(ctx, () => {
    ctx.db.delete(pluginFiles).where(and(eq(pluginFiles.siteId, ctx.siteId), eq(pluginFiles.pluginId, row.pluginId))).run()
    ctx.db.delete(plugins).where(eq(plugins.id, row.id)).run()
    audit(ctx, actor, 'plugin.uninstalled', { type: 'plugin', id: row.id }, { pluginId: row.pluginId, version: row.version })
  })
  await applyPluginRegistry(ctx)
  const pageIds = queuePluginRebuild(ctx, actor)
  return { pluginId: row.pluginId, pageIds }
}

export async function savePluginSettings(ctx: ServiceCtx, actor: ActingAs, id: string, doc: unknown) {
  requireConfigurer(actor)
  const row = requirePlugin(ctx, id)
  const manifest = asManifest(row)
  if (!manifest.settings) throw new AppError('validation_failed', 'This plugin has no settings.', [{ path: 'settings', message: 'This plugin has no settings.' }])
  const compiled = compileObjectSchema(manifest.settings, { path: 'settings', mode: 'settings' })
  if (!compiled.schema) throw new AppError('validation_failed', 'This plugin has no settings.', [{ path: 'settings', message: 'This plugin has no settings.' }])
  const parsed = compiled.schema.safeParse(doc)
  if (!parsed.success) {
    const fields = scrubIssues(zodIssues(parsed.error), doc)
    throw new AppError('validation_failed', fields[0]?.message ?? 'These settings were rejected.', fields)
  }
  const saved: Record<string, unknown> = isRecord(parsed.data) ? { ...parsed.data } : {}
  for (const field of compiled.settingsFields) {
    if (!Object.prototype.hasOwnProperty.call(saved, field.key) && field.hasDefault) saved[field.key] = field.defaultValue
  }
  inTx(ctx, () => {
    const existing = ctx.db
      .select()
      .from(pluginSettings)
      .where(and(eq(pluginSettings.siteId, ctx.siteId), eq(pluginSettings.pluginId, row.pluginId)))
      .get()
    if (existing) {
      ctx.db
        .update(pluginSettings)
        .set({ doc: saved, updatedAt: iso(ctx), updatedBy: actor.id })
        .where(and(eq(pluginSettings.siteId, ctx.siteId), eq(pluginSettings.pluginId, row.pluginId)))
        .run()
    } else {
      ctx.db.insert(pluginSettings).values({ siteId: ctx.siteId, pluginId: row.pluginId, doc: saved, updatedAt: iso(ctx), updatedBy: actor.id }).run()
    }
    audit(ctx, actor, 'plugin.settings', { type: 'plugin', id: row.id }, { pluginId: row.pluginId })
  })
  await applyPluginRegistry(ctx)
  const pageIds = queuePluginRebuild(ctx, actor)
  return { pluginId: row.pluginId, pageIds }
}

/**
 * The site's own CSS for a plugin's blocks (Spencer, 2 Dec 2026 08:48: plugins have settings and CSS that editors
 * change). It is checked like any custom CSS and scoped to each of the plugin's blocks when a page is rendered, after
 * the package's own CSS. Blank clears it. Saving re-renders the live pages that use the plugin, as settings do.
 */
export async function savePluginCss(ctx: ServiceCtx, actor: ActingAs, id: string, css: string) {
  requireConfigurer(actor)
  const row = requirePlugin(ctx, id)
  const manifest = asManifest(row)
  const text = typeof css === 'string' ? css.trim() : ''
  if (text) {
    for (const block of manifest.blocks) {
      const storedType = `${row.pluginId}/${block.type}`
      try {
        const emitted = sanitizeCss(text, { scope: 'plugin', pluginType: storedType, mode: 'emit' })
        const own = getPluginRuntime(storedType, ctx.siteId)?.css ?? ''
        const ownBytes = own ? Buffer.byteLength(sanitizeCss(own, { scope: 'plugin', pluginType: storedType, mode: 'emit' }), 'utf8') : 0
        if (ownBytes + Buffer.byteLength(emitted, 'utf8') > PLUGIN_CSS_PAGE_MAX_BYTES) {
          throw new CssRejected(1, 1, `This plugin's CSS and the package's own are over the ${PLUGIN_CSS_PAGE_MAX_BYTES.toLocaleString('en-GB')} byte limit.`)
        }
      } catch (error) {
        if (error instanceof CssRejected) {
          const message = cssIssueMessage(error)
          throw new AppError('validation_failed', message, [{ path: 'css', message }])
        }
        throw error
      }
    }
  }
  inTx(ctx, () => {
    const existing = ctx.db
      .select()
      .from(pluginSettings)
      .where(and(eq(pluginSettings.siteId, ctx.siteId), eq(pluginSettings.pluginId, row.pluginId)))
      .get()
    if (existing) {
      ctx.db
        .update(pluginSettings)
        .set({ css: text || null, updatedAt: iso(ctx), updatedBy: actor.id })
        .where(and(eq(pluginSettings.siteId, ctx.siteId), eq(pluginSettings.pluginId, row.pluginId)))
        .run()
    } else if (text) {
      ctx.db.insert(pluginSettings).values({ siteId: ctx.siteId, pluginId: row.pluginId, doc: {}, css: text, updatedAt: iso(ctx), updatedBy: actor.id }).run()
    }
    audit(ctx, actor, 'plugin.css', { type: 'plugin', id: row.id }, { pluginId: row.pluginId, bytes: Buffer.byteLength(text, 'utf8') })
  })
  await applyPluginRegistry(ctx)
  const pageIds = queuePluginRebuild(ctx, actor)
  return { pluginId: row.pluginId, css: text, pageIds }
}

export function removePluginData(ctx: ServiceCtx, actor: ActingAs, id: string, confirm: string) {
  requireInstaller(actor)
  if (confirm !== CONFIRM_PHRASE) {
    throw new AppError('validation_failed', 'Type the confirm phrase to remove plugin data.', [{ path: 'confirm', message: 'Type the confirm phrase to remove plugin data.' }])
  }
  const row = findPlugin(ctx, id)
  const pluginId = row?.pluginId ?? id
  const settings = ctx.db
    .select()
    .from(pluginSettings)
    .where(and(eq(pluginSettings.siteId, ctx.siteId), eq(pluginSettings.pluginId, pluginId)))
    .get()
  if (!settings) throw notFound('Plugin data')
  const doc = settings.doc
  inTx(ctx, () => {
    ctx.db.delete(pluginSettings).where(and(eq(pluginSettings.siteId, ctx.siteId), eq(pluginSettings.pluginId, pluginId))).run()
    // The audit row is the copy of this small document. Do not enqueue a database backup.
    audit(ctx, actor, 'plugin.data_removed', { type: 'plugin', id: pluginId }, { pluginId, doc })
  })
  return { pluginId }
}

async function approveInstalled(ctx: ServiceCtx, actor: ActingAs, id: string) {
  if (!actor.isOperator) throw forbidden()
  const row = requirePlugin(ctx, id)
  if (row.status !== 'pending_owner') throw new AppError('invalid_state', 'This plugin is not waiting for an owner.')
  return turnOn(ctx, actor, row, 'plugin.approved')
}

async function approveProposal(ctx: ServiceCtx, actor: ActingAs, id: string): Promise<InstallResult> {
  requireInstaller(actor)
  const row = ctx.db.select().from(pluginProposals).where(and(eq(pluginProposals.siteId, ctx.siteId), eq(pluginProposals.id, id))).get()
  if (!row) throw notFound('That proposal')
  if (row.status !== 'pending') throw new AppError('invalid_state', 'This proposal is not waiting for a decision.')
  const archive = bytesOf(row.archive)
  if (!archive) throw new AppError('validation_failed', 'This proposal has no archive.', [{ path: 'archive', message: 'This proposal has no archive.' }])
  // Approve is the person's confirm for scripts. Origins are confirmed here only when the site lets the installer do that.
  const confirmOrigins = adminConfirmsPluginOrigins(ctx) && !actor.isOperator
  const result = await installPluginArchive(ctx, actor, archive, bytesOf(row.signature), {
    trustScripts: true,
    ...(confirmOrigins ? { confirmOrigins: true } : {}),
  })
  if (result.status === 'needs_trust' || result.status === 'needs_origin_confirm') return result
  ctx.db
    .update(pluginProposals)
    .set({ status: 'approved', decidedBy: actor.id, decidedAt: iso(ctx) })
    .where(eq(pluginProposals.id, row.id))
    .run()
  audit(ctx, actor, 'plugin.approved', { type: 'plugin_proposal', id: row.id }, { pluginId: row.pluginId, version: row.version, via: 'proposal', installStatus: result.status })
  return result
}

export async function approvePlugin(ctx: ServiceCtx, actor: ActingAs, id: string) {
  if (hasPrefix(id, 'pluginProposal')) return approveProposal(ctx, actor, id)
  return approveInstalled(ctx, actor, id)
}

export function rejectPluginProposal(ctx: ServiceCtx, actor: ActingAs, id: string) {
  requireInstaller(actor)
  const row = ctx.db.select().from(pluginProposals).where(and(eq(pluginProposals.siteId, ctx.siteId), eq(pluginProposals.id, id))).get()
  if (!row) throw notFound('That proposal')
  if (row.status !== 'pending') throw new AppError('invalid_state', 'This proposal is not waiting for a decision.')
  ctx.db
    .update(pluginProposals)
    .set({ status: 'rejected', decidedBy: actor.id, decidedAt: iso(ctx) })
    .where(eq(pluginProposals.id, row.id))
    .run()
  audit(ctx, actor, 'plugin.proposal_rejected', { type: 'plugin_proposal', id: row.id }, { pluginId: row.pluginId, version: row.version })
  return { id: row.id, status: 'rejected' as const }
}
