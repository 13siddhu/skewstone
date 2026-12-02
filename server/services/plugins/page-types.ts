// When a plugin is installed (or approved), its sections are allowed on every page type straight away,
// so nobody has to tick them on each page type before using them. Admins can still untick them later.
import { templates } from '../../db/schema'
import { eq } from 'drizzle-orm'
import { can } from '../../../shared/roles'
import { audit } from '../audit'
import type { ActingAs, ServiceCtx } from '../context'
import { publishTemplate } from '../publish-now'
import { editTemplate, readTemplateDoc } from '../templates'

export interface PageTypesAllowed {
  /** Page type keys that now allow the plugin's sections. */
  allowed: string[]
  /** Page type keys left alone because a change to them is waiting for review, or the person can't edit page types. */
  skipped: { key: string; reason: string }[]
}

/**
 * Add `blockTypes` (stored types like "gift-tiers/Tiers") to every page type's allowed sections and publish that.
 * A page type whose draft already differs from what is live (someone is mid-edit or it is in review) is skipped and reported.
 */
export function allowPluginBlocksOnPageTypes(ctx: ServiceCtx, actor: ActingAs, blockTypes: string[]): PageTypesAllowed {
  const out: PageTypesAllowed = { allowed: [], skipped: [] }
  if (!blockTypes.length) return out
  const rows = ctx.db.select().from(templates).where(eq(templates.siteId, ctx.siteId)).all()
  if (!can(actor, 'template.edit')) {
    out.skipped = rows.map((row) => ({ key: row.key, reason: 'You can\'t change page types, so ask an admin to allow these sections.' }))
    return out
  }
  for (const row of rows) {
    if (!row.publishedVersionId) {
      out.skipped.push({ key: row.key, reason: 'This page type is not live yet.' })
      continue
    }
    if (row.draftVersionId && row.draftVersionId !== row.publishedVersionId) {
      out.skipped.push({ key: row.key, reason: 'This page type has unpublished changes, so it was left alone. Allow the sections there by hand.' })
      continue
    }
    const doc = readTemplateDoc(ctx, row, row.publishedVersionId)
    const missing = blockTypes.filter((type) => !doc.allowedBlocks.includes(type))
    if (!missing.length) {
      out.allowed.push(row.key)
      continue
    }
    editTemplate(ctx, actor, row.id, row.draftRevision, { ...doc, allowedBlocks: [...doc.allowedBlocks, ...missing] })
    publishTemplate(ctx, actor, row.id, { note: `Allow sections from a new plugin: ${missing.join(', ')}` })
    out.allowed.push(row.key)
  }
  audit(ctx, actor, 'plugin.page_types_allowed', { type: 'site', id: ctx.siteId }, { blockTypes, allowed: out.allowed, skipped: out.skipped.map((s) => s.key) })
  return out
}
