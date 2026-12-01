// Agent changes: the unit an agent works in. A change is a titled set of draft edits across pages and site parts,
// with a stated reason and the way back. See ADR 0018 and docs/agent-gateway.md#changes.
// The token is its owner (Spencer, 2 Dec 2026): a change is only a batch for the agent's convenience. Publishing it calls
// the same publish functions the builder routes call (publishPage, publishSitePart), with the same can() and the same
// public-URL and address rules. There is no permission decision here.
//
// Life of a change:   open  ->  publishing -> published (the owner's role published it)
//                     published -> undone               (an undo change was published)
//                     open  ->  discarded               (thrown away before it was sent anywhere)
import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { sameDraft } from '../../../shared/clone'
import { diffPages, type PageDiff } from '../../../shared/diff'
import { newId } from '../../../shared/ids'
import { can } from '../../../shared/roles'
import { liveAddress } from '../address'
import type { InternalOp } from '../../../shared/ops'
import type { SitePartDoc, SitePartKind } from '../../../shared/site-parts'
import { FLOOR_MESSAGES, isMoneyBlockType, type AgentAction, type FloorFlag, type PartFacts } from '../../../shared/agent/rules'
import { linkDelta, textLeaves, wordsChanged } from '../../../shared/agent/content'
import { agentChanges, pages, reviews, siteParts, sites, users, type AgentChangeStatus } from '../../db/schema'
import { audit } from '../audit'
import { inTx, iso, type ActingAs, type ServiceCtx } from '../context'
import { AppError, notFound } from '../errors'
import { notify, usersWithRoles } from '../notify'
import { applyPageOps, binPage, readDoc, requirePage, restoreVersion, undoOp } from '../pages'
import { unpublishPage } from '../publish'
import { checksFor, summariseDiff } from '../reviews'
import { assertMayPublishPages, publishPage, publishPageNow, publishSitePart } from '../publish-now'
import { editSitePart, readSitePartDoc, requireSitePart, sitePartChecks } from '../site-parts'
import { assertCanPublish, recordViolation, takeCall } from './limits'
import { queueWebhook } from './webhook'
import type { AgentTokenRow, SignedInAgent } from './tokens'
import type { FieldIssue } from '../../../shared/issues'

export type ChangeRow = typeof agentChanges.$inferSelect

export interface ChangeTarget {
  type: 'page' | 'site_part'
  id: string
  label: string
  path?: string
  partKind?: SitePartKind
  /** True when this change created the page. */
  created?: boolean
  actions: AgentAction[]
  /** Draft revision after the agent's last edit. If it moves, someone else has changed the draft since. */
  revision: number
  /** Was there unpublished work on this page or part, from someone else, when the agent first touched it? */
  foreignDraft: boolean
  /** Page operation ids the agent made, so a discard can take them back one by one. */
  opIds: string[]
  /** Site parts are replaced whole, so the document before the first edit is kept for discard. */
  beforeDoc?: unknown
  /** Filled in when the change is sent for review or published. */
  reviewId?: string
  beforePublishedVersionId?: string | null
  afterVersionId?: string
}

export function changeTargets(row: ChangeRow): ChangeTarget[] {
  return row.targets as ChangeTarget[]
}

// ---------------------------------------------------------------------------------------------------------------------
// Staging

function createChangeRow(ctx: ServiceCtx, agent: SignedInAgent, input: { title: string; reason: string; undoOf?: string }): ChangeRow {
  const id = newId('agentChange', ctx.now().getTime())
  const now = iso(ctx)
  ctx.db
    .insert(agentChanges)
    .values({ id, siteId: ctx.siteId, tokenId: agent.token.id, ownerUserId: agent.actor.id, title: input.title.slice(0, 120), reason: input.reason, status: 'open', targets: [], undoOf: input.undoOf ?? null, testId: randomUUID(), createdAt: now, updatedAt: now })
    .run()
  audit(ctx, agent.actor, 'agent.change.created', { type: 'agent_change', id }, { title: input.title, reason: input.reason })
  return requireChange(ctx, id)
}

export function requireChange(ctx: ServiceCtx, id: string): ChangeRow {
  const row = ctx.db.select().from(agentChanges).where(and(eq(agentChanges.id, id), eq(agentChanges.siteId, ctx.siteId))).get()
  if (!row) throw notFound('That change')
  return row
}

/** A change an agent may use: its own token's, and still open. */
export function requireOpenChange(ctx: ServiceCtx, agent: SignedInAgent, id: string): ChangeRow {
  const row = requireChange(ctx, id)
  if (row.tokenId !== agent.token.id) throw notFound('That change')
  if (row.status !== 'open') {
    throw new AppError('invalid_state', `Change ${id} is "${row.status}", so it cannot be edited any more. Leave out change_id to start a new change.`, undefined, { status: row.status })
  }
  return row
}

/** A change this token made, in any state. */
export function requireOwnChange(ctx: ServiceCtx, agent: SignedInAgent, id: string): ChangeRow {
  const row = requireChange(ctx, id)
  if (row.tokenId !== agent.token.id) throw notFound('That change')
  return row
}

function pageHasPendingDraft(ctx: ServiceCtx, page: typeof pages.$inferSelect): boolean {
  if (!page.draftVersionId) return false
  if (!page.publishedVersionId) return true
  if (page.publishedPath && page.path !== page.publishedPath) return true
  if (page.draftVersionId === page.publishedVersionId) return false
  return !sameDraft(readDoc(ctx, page.draftVersionId), readDoc(ctx, page.publishedVersionId))
}

function partHasPendingDraft(ctx: ServiceCtx, part: typeof siteParts.$inferSelect): boolean {
  if (!part.draftVersionId) return false
  if (!part.publishedVersionId) return true
  if (part.draftVersionId === part.publishedVersionId) return false
  return !sameDraft(readSitePartDoc(ctx, part, part.draftVersionId), readSitePartDoc(ctx, part, part.publishedVersionId))
}

/** Handed to a tool while it stages edits. Everything it does is in one transaction with the change row. */
export class ChangeHandle {
  constructor(
    readonly ctx: ServiceCtx,
    readonly agent: SignedInAgent,
    public row: ChangeRow,
    private targets: ChangeTarget[],
  ) {}

  get targetList(): ChangeTarget[] {
    return this.targets
  }

  get actor(): ActingAs {
    return this.agent.actor
  }

  private find(type: ChangeTarget['type'], id: string) {
    return this.targets.find((t) => t.type === type && t.id === id)
  }

  /** Register a page as part of this change (first touch records whether someone else already has unpublished work on it). */
  touchPage(pageId: string, action: AgentAction) {
    const page = requirePage(this.ctx, pageId)
    if (page.workflowState === 'approved') throw new AppError('invalid_state', `The page "${page.title}" is being published right now. Try again in a moment.`, undefined, { pageId })
    let target = this.find('page', pageId)
    if (!target) {
      target = { type: 'page', id: pageId, label: page.title, path: page.path, actions: [], revision: page.draftRevision, foreignDraft: pageHasPendingDraft(this.ctx, page), opIds: [] }
      this.targets.push(target)
    }
    if (!target.actions.includes(action)) target.actions.push(action)
    return { page, target }
  }

  touchSitePart(partId: string, action: AgentAction) {
    const part = requireSitePart(this.ctx, partId)
    if (part.workflowState === 'approved') throw new AppError('invalid_state', `The ${part.label.toLowerCase()} is being published right now. Try again in a moment.`, undefined, { partId })
    let target = this.find('site_part', partId)
    if (!target) {
      target = { type: 'site_part', id: partId, label: part.label, partKind: part.kind, actions: [], revision: part.draftRevision, foreignDraft: partHasPendingDraft(this.ctx, part), opIds: [], beforeDoc: readSitePartDoc(this.ctx, part) }
      this.targets.push(target)
    }
    if (!target.actions.includes(action)) target.actions.push(action)
    return { part, target }
  }

  /** Change a page draft with page operations. All or nothing. */
  editPage(pageId: string, action: AgentAction, ops: InternalOp[]) {
    const { page, target } = this.touchPage(pageId, action)
    const result = applyPageOps(this.ctx, this.actor, pageId, page.draftRevision, ops)
    target.revision = result.revision
    target.opIds.push(...result.opIds)
    target.label = result.doc.title
    target.path = result.meta.path
    return result
  }

  /** Replace a site part's draft document. */
  editPart(partId: string, action: AgentAction, doc: SitePartDoc) {
    const { part, target } = this.touchSitePart(partId, action)
    const result = editSitePart(this.ctx, this.actor, partId, part.draftRevision, doc)
    target.revision = result.revision
    return result
  }

  /** Register a page this change just created. */
  addCreatedPage(page: { id: string; title: string; path: string; draftRevision: number; template?: string }, action: AgentAction) {
    this.targets.push({ type: 'page', id: page.id, label: page.title, path: page.path, created: true, actions: [action], revision: page.draftRevision, foreignDraft: false, opIds: [] })
  }

  pageTarget(pageId: string): ChangeTarget | undefined {
    return this.find('page', pageId)
  }

  save() {
    this.row = this.updateRow({ targets: this.targets })
  }

  updateRow(patch: Partial<typeof agentChanges.$inferInsert>): ChangeRow {
    this.ctx.db.update(agentChanges).set({ ...patch, updatedAt: iso(this.ctx) }).where(eq(agentChanges.id, this.row.id)).run()
    return requireChange(this.ctx, this.row.id)
  }
}

/**
 * Run a staging function against an open change (or a new one), atomically.
 * If the function throws, nothing is kept: no draft edit, no new change.
 */
export function runInChange<T>(ctx: ServiceCtx, agent: SignedInAgent, input: { changeId?: string; title: string; reason: string }, fn: (h: ChangeHandle) => T): { change: ChangeRow; result: T } {
  if (agent.token.access !== 'draft') throw new AppError('forbidden', 'This token is read-only. Ask the site owner for a token that can make drafts.')
  return inTx(ctx, () => {
    const row = input.changeId ? requireOpenChange(ctx, agent, input.changeId) : createChangeRow(ctx, agent, input)
    const handle = new ChangeHandle(ctx, agent, row, structuredClone(changeTargets(row)))
    const result = fn(handle)
    if (!handle.targetList.length) throw new AppError('no_matches', 'Nothing was changed.')
    handle.save()
    audit(ctx, agent.actor, 'agent.change.edited', { type: 'agent_change', id: row.id }, { targets: handle.targetList.map((t) => ({ type: t.type, id: t.id, actions: t.actions })) })
    return { change: handle.row, result }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Evaluating

export interface TextChange {
  where: string
  before: string
  after: string
}

export interface TargetEvaluation {
  target: ChangeTarget
  facts: PartFacts
  summary: string
  unchanged: boolean
  blocks?: PageDiff['blocks']
  meta?: string[]
  textChanges: TextChange[]
  blocking: FieldIssue[]
  warnings: FieldIssue[]
}

export interface ChangeEvaluation {
  /** Things the person should know before publishing (money sections, someone else's unpublished work, failing checks). Not permissions. */
  warnings: string[]
  targets: TargetEvaluation[]
  blocking: FieldIssue[]
}

function textDiff(before: unknown, after: unknown, limit = 25): TextChange[] {
  const a = new Map(textLeaves(before).map((l) => [l.path.join('.'), l.text]))
  const b = new Map(textLeaves(after).map((l) => [l.path.join('.'), l.text]))
  const out: TextChange[] = []
  for (const [k, v] of b) if (a.get(k) !== v && out.length < limit) out.push({ where: k, before: a.get(k) ?? '', after: v })
  for (const [k, v] of a) if (!b.has(k) && out.length < limit) out.push({ where: k, before: v, after: '' })
  return out
}

function sectionIsMoney(ctx: ServiceCtx, type: string): boolean {
  return isMoneyBlockType(type) || ctx.registry.get(type)?.plugin?.money === true
}

function siteOrigin(ctx: ServiceCtx): string | null {
  const domain = ctx.db.select({ d: sites.primaryDomain }).from(sites).where(eq(sites.id, ctx.siteId)).get()?.d
  return domain ? `https://${domain}` : null
}

/** What would happen to each part, with warnings for the person. Read-only. */
export function evaluateTargets(ctx: ServiceCtx, _token: AgentTokenRow, targets: ChangeTarget[], opts: { actions?: AgentAction[] } = {}): ChangeEvaluation {
  const origin = siteOrigin(ctx)
  const out: TargetEvaluation[] = []
  // An undo puts back links that were live before, so they are not "new" links.
  const restoring = <T extends { linksAdded: number; newLinkDomains: string[] }>(l: T): T => (opts.actions?.length === 1 && opts.actions[0] === 'undo_change' ? { ...l, linksAdded: 0, newLinkDomains: [] } : l)
  for (const t of targets) {
    const floor: FloorFlag[] = []
    if (t.type === 'page') {
      const page = requirePage(ctx, t.id)
      const draft = readDoc(ctx, page.draftVersionId!)
      const live = page.publishedVersionId ? readDoc(ctx, page.publishedVersionId) : null
      const diff = diffPages(live, draft)
      const checks = checksFor(ctx, page.template, draft)
      const holdsMoney = draft.blocks.some((b) => sectionIsMoney(ctx, b.type)) || !!live?.blocks.some((b) => sectionIsMoney(ctx, b.type))
      if (diff.blocks.some((c) => sectionIsMoney(ctx, c.type))) floor.push('money_section_touched')
      if (t.foreignDraft || page.draftRevision !== t.revision) floor.push('foreign_draft')
      if (checks.blocking.length) floor.push('checks_failing')
      const links = restoring(linkDelta(live ?? { blocks: [] }, draft, 'block', origin))
      const metaChanged = diff.meta.length > 0 && live !== null
      const unchanged = live !== null && !diff.blocks.length && !metaChanged && page.path === (page.publishedPath ?? page.path)
      out.push({
        target: { ...t, label: page.title, path: page.path },
        facts: {
          target: { type: 'page', id: page.id, path: page.path, template: page.template, label: page.title, holdsMoney },
          actions: opts.actions ?? t.actions,
          stats: { sectionsTouched: diff.blocks.length + (metaChanged ? 1 : 0), wordsChanged: wordsChanged(live ?? { blocks: [] }, draft), ...links },
          floor: [...new Set(floor)],
        },
        summary: live ? summariseDiff(diff, (type) => ctx.registry.get(type)?.label.toLowerCase() ?? type) : `New page. ${summariseDiff(diff, (type) => ctx.registry.get(type)?.label.toLowerCase() ?? type)}`,
        unchanged,
        blocks: diff.blocks,
        meta: diff.meta,
        textChanges: textDiff(live ?? { blocks: [] }, draft),
        blocking: checks.blocking.map((i) => ({ ...i, path: `${page.path}: ${i.path}` })),
        warnings: checks.warnings,
      })
    } else {
      const part = requireSitePart(ctx, t.id)
      const draft = readSitePartDoc(ctx, part)
      const live = part.publishedVersionId ? readSitePartDoc(ctx, part, part.publishedVersionId) : null
      const checks = sitePartChecks(ctx, part.kind, draft)
      if (t.foreignDraft || part.draftRevision !== t.revision) floor.push('foreign_draft')
      if (checks.blocking.length) floor.push('checks_failing')
      const links = restoring(linkDelta(live ?? {}, draft, 'sitepart', origin))
      const unchanged = live !== null && sameDraft(live, draft)
      out.push({
        target: { ...t, label: part.label },
        facts: {
          target: { type: 'site_part', id: part.id, partKind: part.kind, label: part.label },
          actions: opts.actions ?? t.actions,
          stats: { sectionsTouched: 1, wordsChanged: wordsChanged(live ?? {}, draft), ...links },
          floor: [...new Set(floor)],
        },
        summary: live ? `Changed the ${part.label.toLowerCase()}` : `New ${part.label.toLowerCase()}`,
        unchanged,
        textChanges: textDiff(live ?? {}, draft),
        blocking: checks.blocking.map((i) => ({ ...i, path: `${part.label}: ${i.path}` })),
        warnings: checks.warnings,
      })
    }
  }
  const warnings = [...new Set(out.flatMap((o) => o.facts.floor.map((f) => `${FLOOR_MESSAGES[f]} (${o.target.type === 'page' ? `the page "${o.target.label}"` : `the ${o.target.label.toLowerCase()}`})`)))]
  return { warnings, targets: out, blocking: out.flatMap((o) => o.blocking) }
}

export function evaluateChange(ctx: ServiceCtx, agent: SignedInAgent, row: ChangeRow): ChangeEvaluation {
  return evaluateTargets(ctx, agent.token, changeTargets(row))
}

// ---------------------------------------------------------------------------------------------------------------------
// Publishing

interface SendOptions {
  /** An admin undoing an agent change from the builder (it puts back what was live). */
  adminActor?: ActingAs
  evaluation?: ChangeEvaluation
  note?: string
  /** The live addresses the person said yes to (publish_change confirm_url). */
  confirmUrls?: string[]
}

/** A draft token can publish pages when its owner's role can (the token is the person). */
export function rolePublishesPages(agent: SignedInAgent): boolean {
  return agent.token.access === 'draft' && can(agent.actor, 'page.edit') && can(agent.actor, 'page.publish')
}

function changed(ev: ChangeEvaluation) {
  return ev.targets.filter((t) => !t.unchanged)
}

/** The live addresses publish_change needs the person to confirm. */
export function addressesToConfirm(ctx: ServiceCtx, ev: ChangeEvaluation): string[] {
  return changed(ev)
    .filter((t) => t.target.type === 'page')
    .map((t) => liveAddress(ctx, t.target.path ?? '/'))
}

function emailBody(row: ChangeRow, ev: ChangeEvaluation, verb: string): string {
  const lines = [`${verb}: ${row.title}`, `The agent's stated reason: ${row.reason}`, '']
  for (const t of ev.targets) {
    lines.push(`${t.target.type === 'page' ? `Page "${t.target.label}" (${t.target.path})` : `The ${t.target.label.toLowerCase()}`}: ${t.summary}.`)
    for (const c of t.textChanges.slice(0, 8)) lines.push(`  - "${c.before.slice(0, 120)}"  becomes  "${c.after.slice(0, 120)}"`)
    if (t.facts.stats.linksRemoved) lines.push(`  - ${t.facts.stats.linksRemoved} link(s) removed`)
    if (t.facts.stats.linksAdded) lines.push(`  - ${t.facts.stats.linksAdded} link(s) added: ${t.facts.stats.newLinkDomains.join(', ')}`)
  }
  lines.push('', `Change id: ${row.id}`)
  return lines.join('\n')
}

/**
 * Publish every changed page and part of a change, as the token's owner, through the same functions the builder uses:
 * publishPage (role, public URL, confirmed address) and publishSitePart (role). One transaction, so all or nothing.
 */
export function sendChange(ctx: ServiceCtx, agent: SignedInAgent, row: ChangeRow, opts: SendOptions) {
  return inTx(ctx, () => {
    const ev = opts.evaluation ?? evaluateChange(ctx, agent, row)
    const actor = opts.adminActor ?? agent.actor
    if (!opts.adminActor) assertCanPublish(ctx, agent.token)
    const via = opts.adminActor ? ('admin_undo' as const) : ('agent' as const)
    const basis = opts.adminActor ? `Undo by an admin of an agent change (token "${agent.token.name}").` : `Published through token "${agent.token.name}" as its owner (${agent.actor.role}).`
    const note = `Published by agent "${agent.token.name}" for the owner. Reason given by the agent: ${row.reason}${opts.note ? ` Note: ${opts.note}` : ''}`
    const changedPages = changed(ev).filter((t) => t.target.type === 'page').map((t) => t.target.id)
    // The same check as the builder's Publish button, for every page at once, so one error names every address.
    if (!opts.adminActor && changedPages.length) assertMayPublishPages(ctx, actor, changedPages, opts.confirmUrls ?? [], 'confirm_url')
    const confirmed = opts.adminActor ? null : addressesToConfirm(ctx, ev).join(', ') || null

    const targets = changeTargets(row).map((t) => ({ ...t }))
    const jobIds: string[] = []
    for (const t of targets) {
      const evalT = ev.targets.find((e) => e.target.id === t.id && e.target.type === t.type)!
      if (evalT.unchanged) continue
      if (t.type === 'page') {
        t.beforePublishedVersionId = requirePage(ctx, t.id).publishedVersionId
        const r = opts.adminActor ? publishPageNow(ctx, actor, t.id, { note, basis, via }) : publishPage(ctx, actor, t.id, { addresses: opts.confirmUrls ?? [], field: 'confirm_url', note, basis, via })
        t.reviewId = r.publishId
        jobIds.push(r.jobId)
      } else {
        t.beforePublishedVersionId = requireSitePart(ctx, t.id).publishedVersionId
        const r = publishSitePart(ctx, actor, t.id, { note, basis, via })
        t.reviewId = r.publishId
        jobIds.push(r.jobId)
      }
    }

    if (!opts.adminActor) takeCall(ctx, agent.token, 'publish')
    const now = iso(ctx)
    const status: AgentChangeStatus = 'publishing'
    ctx.db
      .update(agentChanges)
      .set({ status, targets, decision: { outcome: 'publish', via, reasons: ev.warnings, ...(confirmed ? { confirmedUrl: confirmed } : {}), jobIds }, appliedAt: now, updatedAt: now })
      .where(eq(agentChanges.id, row.id))
      .run()
    audit(ctx, actor, 'agent.change.published', { type: 'agent_change', id: row.id }, {
      title: row.title,
      reason: row.reason,
      via,
      warnings: ev.warnings,
      ...(confirmed ? { role: agent.actor.role, confirmedUrl: confirmed } : {}),
      targets: ev.targets.map((t) => ({ type: t.target.type, id: t.target.id, summary: t.summary, stats: t.facts.stats, textChanges: t.textChanges.slice(0, 10) })),
    })
    const admins = usersWithRoles(ctx, ['admin'])
    notify(ctx, [row.ownerUserId, ...admins], 'agent_change', `Agent "${agent.token.name}" published: ${row.title}. Change id ${row.id}.`, { type: 'agent_change', id: row.id }, emailBody(row, ev, `Agent "${agent.token.name}" published a change${opts.adminActor ? ' (undo by an admin)' : ''}. To take it back, ask the agent to run undo_change on ${row.id}, or open Settings > Agents > Changes in the builder and press Undo (${(process.env.SITEBUILDER_ORIGIN ?? '').replace(/\/+$/, '')}/settings/agents/changes/${row.id})`))
    const hook = { id: row.id, title: row.title, status, preview_path: `/settings/agents/changes/${row.id}` }
    queueWebhook(ctx, 'published', () => ({
      text: `Agent "${agent.token.name}" published: ${row.title}${opts.adminActor ? ' (undo by an admin)' : ''}. Change ${row.id}.`,
      token: { id: agent.token.id, name: agent.token.name },
      change: hook,
      details: { pages: ev.targets.length },
    }))
    return { change: requireChange(ctx, row.id), evaluation: ev, published: true, confirmed }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping the change row in step with its publish records

/** Bring a change's status up to date from its publish records (publish jobs run in the background). */
export function refreshChange(ctx: ServiceCtx, row: ChangeRow): ChangeRow {
  if (row.status === 'published') {
    // An undo that has gone live marks this change "undone". Look at any undo still on its way.
    const pending = ctx.db.select().from(agentChanges).where(and(eq(agentChanges.undoOf, row.id), inArray(agentChanges.status, ['publishing', 'review']))).all()
    if (!pending.length) return row
    for (const u of pending) refreshChange(ctx, u)
    return requireChange(ctx, row.id)
  }
  if (row.status !== 'publishing' && row.status !== 'review') return row
  const targets = changeTargets(row).map((t) => ({ ...t }))
  const withReview = targets.filter((t) => t.reviewId)
  if (!withReview.length) return row
  const states = withReview.map((t) => ctx.db.select().from(reviews).where(eq(reviews.id, t.reviewId!)).get())
  if (states.some((r) => !r)) return row
  let status: AgentChangeStatus = row.status
  let decision = row.decision as Record<string, unknown> | null
  if (states.every((r) => r!.state === 'published')) {
    withReview.forEach((t, i) => (t.afterVersionId = states[i]!.versionId))
    status = 'published'
  } else if (row.status === 'publishing' && states.some((r) => r!.state === 'failed')) {
    status = 'failed'
    decision = { ...(decision ?? {}), failure: states.find((r) => r!.state === 'failed')?.decisionComment ?? 'Publishing failed.' }
  } else return row
  const patch: Partial<typeof agentChanges.$inferInsert> = { status, targets, decision, publishedAt: status === 'published' ? iso(ctx) : row.publishedAt }
  ctx.db.update(agentChanges).set({ ...patch, updatedAt: iso(ctx) }).where(eq(agentChanges.id, row.id)).run()
  if (status === 'published' && row.undoOf) {
    ctx.db.update(agentChanges).set({ status: 'undone', updatedAt: iso(ctx) }).where(and(eq(agentChanges.id, row.undoOf), eq(agentChanges.status, 'published'))).run()
  }
  return requireChange(ctx, row.id)
}

export function listChanges(ctx: ServiceCtx, agent: SignedInAgent, q: { status?: AgentChangeStatus; limit: number }) {
  const rows = ctx.db
    .select()
    .from(agentChanges)
    .where(and(eq(agentChanges.tokenId, agent.token.id), q.status ? eq(agentChanges.status, q.status) : undefined))
    .orderBy(desc(agentChanges.createdAt))
    .limit(q.limit)
    .all()
  // Refresh every row first: an undo going live marks its original "undone", which may be an earlier row.
  for (const r of rows) refreshChange(ctx, r)
  return rows.map((r) => requireChange(ctx, r.id))
}

// ---------------------------------------------------------------------------------------------------------------------
// Discard and undo

/** Throw away an open change: take the agent's edits back out of the drafts. Refused if someone else has touched them since. */
export function discardChange(ctx: ServiceCtx, agent: SignedInAgent, changeId: string) {
  return inTx(ctx, () => {
    const row = requireOwnChange(ctx, agent, changeId)
    if (row.status !== 'open') throw new AppError('invalid_state', `Change ${row.id} is "${row.status}". Only an open change can be discarded. To take back something that is live, use undo_change.`, undefined, { status: row.status })
    const conflicts: string[] = []
    for (const t of changeTargets(row)) {
      if (t.type === 'page') {
        const page = requirePage(ctx, t.id)
        if (t.created) {
          binPage(ctx, agent.actor, t.id)
          continue
        }
        if (page.draftRevision !== t.revision) {
          conflicts.push(`${page.title}: it was changed by someone else after the agent's edit`)
          continue
        }
        for (const opId of [...t.opIds].reverse()) undoOp(ctx, agent.actor, t.id, opId)
      } else {
        const part = requireSitePart(ctx, t.id)
        if (part.draftRevision !== t.revision) {
          conflicts.push(`${part.label}: it was changed by someone else after the agent's edit`)
          continue
        }
        editSitePart(ctx, agent.actor, t.id, part.draftRevision, t.beforeDoc)
      }
    }
    if (conflicts.length) throw new AppError('conflict', `The change was not discarded, because ${conflicts.join('; ')}. A person can discard the draft in the builder.`, undefined, { conflicts })
    ctx.db.update(agentChanges).set({ status: 'discarded', updatedAt: iso(ctx) }).where(eq(agentChanges.id, row.id)).run()
    audit(ctx, agent.actor, 'agent.change.discarded', { type: 'agent_change', id: row.id })
    return requireChange(ctx, row.id)
  })
}

/**
 * Undo a published change. Puts each page and part back to the version that was live before it, as a new change that
 * is published as the token's owner, through the same publish functions as the builder (role, public URL, confirmed
 * addresses). An admin can undo directly from the builder. Refused if anyone has published over the change since (use a site rollback then).
 */
export function undoChange(ctx: ServiceCtx, agent: SignedInAgent, changeId: string, input: { reason: string; adminActor?: ActingAs; confirmUrls?: string[] }) {
  return inTx(ctx, () => {
    const original = refreshChange(ctx, input.adminActor ? requireChange(ctx, changeId) : requireOwnChange(ctx, agent, changeId))
    if (original.status !== 'published') {
      throw new AppError('invalid_state', original.status === 'undone' ? `Change ${original.id} was already undone.` : `Change ${original.id} is "${original.status}". Only a published change can be undone. If it is still open, use discard_change.`, undefined, { status: original.status })
    }
    const conflicts: string[] = []
    const targets = changeTargets(original)
    for (const t of targets) {
      const live = t.type === 'page' ? requirePage(ctx, t.id).publishedVersionId : requireSitePart(ctx, t.id).publishedVersionId
      if (live !== t.afterVersionId) conflicts.push(`${t.label}: it has been published again since this change`)
    }
    if (conflicts.length) throw new AppError('conflict', `Cannot undo change ${original.id} automatically, because ${conflicts.join('; ')}. Undoing would also remove the later work. Ask an admin to roll the site back to an earlier release, or make the edit you want as a new change.`, undefined, { conflicts })

    // Pages this change created have no earlier live version, so undoing means taking them offline. The other parts
    // are put back first, then the new pages are taken offline (publish jobs run in order, so menus stop linking to
    // them before they go). The token may do this when its owner's role can take pages offline in the builder
    // (page.unpublish, publisher and up), through the same unpublishPage the builder uses.
    const created = targets.filter((t) => t.type === 'page' && !t.beforePublishedVersionId)
    if (created.length && !input.adminActor && !can(agent.actor, 'page.unpublish')) {
      throw new AppError('forbidden', `Undoing change ${original.id} means taking ${created.length === 1 ? `the page "${created[0]!.label}"` : `${created.length} pages`} offline, and your role (${agent.actor.role}) cannot take pages offline. Nothing was changed.`)
    }
    const rest = targets.filter((t) => !created.includes(t))
    const actor = input.adminActor ?? agent.actor
    const takeOffline = () => {
      for (const t of created) {
        const page = requirePage(ctx, t.id)
        if (!page.publishedVersionId) continue
        unpublishPage(ctx, actor, t.id)
      }
      if (created.length) audit(ctx, actor, 'agent.change.pages_taken_offline', { type: 'agent_change', id: original.id }, { pages: created.map((t) => ({ id: t.id, title: t.label, path: t.path })) })
    }
    if (!rest.length) {
      // Nothing to put back, only pages to take down: no undo change is needed.
      takeOffline()
      ctx.db.update(agentChanges).set({ status: 'undone', updatedAt: iso(ctx) }).where(eq(agentChanges.id, original.id)).run()
      audit(ctx, actor, 'agent.change.undone', { type: 'agent_change', id: original.id }, { reason: input.reason, pagesTakenOffline: created.length })
      return { undo: null, original: requireChange(ctx, original.id), evaluation: null, published: true, pagesTakenOffline: created.map((t) => t.label) }
    }

    const undoAgent: SignedInAgent = agent
    const undoRow = createChangeRow(ctx, undoAgent, { title: `Undo: ${original.title}`, reason: input.reason, undoOf: original.id })
    const handle = new ChangeHandle(ctx, undoAgent, undoRow, [])
    for (const t of rest) {
      if (t.type === 'page') {
        handle.touchPage(t.id, 'undo_change')
        const page = requirePage(ctx, t.id)
        const restored = restoreVersion(ctx, actor, t.id, t.beforePublishedVersionId!)
        const tt = handle.pageTarget(t.id)!
        tt.revision = restored.revision
        tt.foreignDraft = tt.foreignDraft || page.draftRevision !== t.revision
      } else {
        // A part that was never live before the change: an admin puts back the document as it was before the agent's
        // edit (that publishes it). An agent cannot.
        if (!t.beforePublishedVersionId && !(input.adminActor && t.beforeDoc)) throw new AppError('invalid_state', `The ${t.label.toLowerCase()} had no earlier live version to go back to. Ask an admin to undo it from Settings > Agents, or to roll the site back.`)
        const part = requireSitePart(ctx, t.id)
        const { target } = handle.touchSitePart(t.id, 'undo_change')
        target.foreignDraft = target.foreignDraft || part.draftRevision !== t.revision
        const before = t.beforePublishedVersionId ? readSitePartDoc(ctx, part, t.beforePublishedVersionId) : (t.beforeDoc as SitePartDoc)
        target.revision = editSitePart(ctx, actor, t.id, part.draftRevision, before).revision
      }
    }
    handle.save()
    const row = handle.row
    const evaluation = evaluateTargets(ctx, agent.token, changeTargets(row), { actions: ['undo_change'] })
    // All or nothing: the new pages only go offline if the rest of the undo goes live with them (one transaction).
    const sent = sendChange(ctx, agent, row, { evaluation, adminActor: input.adminActor, confirmUrls: input.confirmUrls })
    if (created.length) takeOffline()
    return { undo: sent.change, original: requireChange(ctx, original.id), evaluation, published: sent.published, pagesTakenOffline: created.map((t) => t.label) }
  })
}

/** Summary of an owner and token for the admin screens. */
export function ownerName(ctx: ServiceCtx, userId: string): string {
  return ctx.db.select({ name: users.name }).from(users).where(eq(users.id, userId)).get()?.name ?? 'Someone'
}

export function violationGuard<T>(ctx: ServiceCtx, token: AgentTokenRow, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (error instanceof AppError && ['never_list', 'forbidden'].includes(error.code)) recordViolation(ctx, token)
    throw error
  }
}

