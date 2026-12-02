// The platform operator flag is god mode (ADR 0007, amended 2 Dec 2026): full access to everything, content included,
// with or without a site role. So only an existing operator may set or clear it.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, users } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import { AppError } from '../server/services/errors'
import { inviteUser, updateUser } from '../server/services/users'
import { ACTION_NAMES, actorOf, can, effectiveRole } from '../shared/roles'
import { createPublishHandler, unpublishPage } from '../server/services/publish'
import { applyPageOps, binPage, createPage, getPage } from '../server/services/pages'
import { approveReview, submitPage } from '../server/services/reviews'
import { runJobsOnce } from '../server/services/jobs'
import { EMB, IMG } from './helpers'
import { setup } from './helpers'

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    if (e instanceof AppError) return e.code
    throw e
  }
  return 'ok'
}

function world() {
  const s = setup()
  const { user } = createUser(s.ctx, { email: 'owner@example.org', name: 'Owner', role: 'admin', isOperator: true, password: 'a-long-test-password' })
  const operator = { id: user.id, role: user.role, isOperator: true }
  const flag = (id: string) => s.ctx.db.select().from(users).where(eq(users.id, id)).get()!.isOperator
  return { ...s, operator, flag }
}

describe('who may set the operator flag', () => {
  it('a site admin who is not an operator cannot make themselves one', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.admin.id, { isOperator: true }))).toBe('forbidden')
    expect(w.flag(w.admin.id)).toBe(false)
  })

  it('a site admin who is not an operator cannot make someone else one', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.editor.id, { isOperator: true }))).toBe('forbidden')
    expect(w.flag(w.editor.id)).toBe(false)
  })

  it('a site admin who is not an operator cannot invite an operator', () => {
    const w = world()
    expect(code(() => inviteUser(w.ctx, w.admin, { email: 'new@example.org', name: 'New', role: 'editor', isOperator: true }))).toBe('forbidden')
    expect(w.ctx.db.select().from(users).where(eq(users.email, 'new@example.org')).get()).toBeUndefined()
  })

  it('a site admin who is not an operator cannot clear the flag on an operator', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.operator.id, { isOperator: false }))).toBe('forbidden')
    expect(w.flag(w.operator.id)).toBe(true)
  })

  it('a non-operator can still do everything else on users, and can resend the flag unchanged', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.editor.id, { role: 'approver', isOperator: false }))).toBe('ok')
    expect(code(() => updateUser(w.ctx, w.admin, w.operator.id, { isOperator: true }))).toBe('ok')
    expect(code(() => inviteUser(w.ctx, w.admin, { email: 'new@example.org', name: 'New', role: 'editor', isOperator: false }))).toBe('ok')
    expect(code(() => inviteUser(w.ctx, w.admin, { email: 'new2@example.org', name: 'New', role: 'editor' }))).toBe('ok')
  })

  it('an operator can set and clear the flag, including on themselves, and it is audited', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.operator, w.editor.id, { isOperator: true }))).toBe('ok')
    expect(w.flag(w.editor.id)).toBe(true)
    expect(code(() => updateUser(w.ctx, w.operator, w.editor.id, { isOperator: false }))).toBe('ok')
    expect(w.flag(w.editor.id)).toBe(false)
    const out = inviteUser(w.ctx, w.operator, { email: 'host@example.org', name: 'Host', role: 'editor', isOperator: true })
    expect(w.flag(out.user.id)).toBe(true)
  })

})

describe('an operator has full access, with or without a site role', () => {
  it('can() allows every action for an operator, whatever their role, including no role', () => {
    for (const role of ['none', 'editor', 'approver', 'admin'] as const) {
      for (const action of ACTION_NAMES) expect(can({ role, isOperator: true }, action), `${role} ${action}`).toBe(true)
    }
  })

  it('a person who is not an operator still gets only what their role gives', () => {
    expect(can({ role: 'editor', isOperator: false }, 'review.decide')).toBe(false)
    expect(can({ role: 'approver', isOperator: false }, 'users.manage')).toBe(false)
    for (const action of ACTION_NAMES) expect(can({ role: 'none', isOperator: false }, action), action).toBe(false)
  })

  it('an operator counts as an admin wherever a role is compared, and a plain user keeps their own role', () => {
    expect(effectiveRole({ role: 'none', isOperator: true })).toBe('admin')
    expect(effectiveRole({ role: 'editor', isOperator: true })).toBe('admin')
    expect(effectiveRole({ role: 'editor', isOperator: false })).toBe('editor')
    expect(actorOf({ id: 'usr_1', role: 'none', isOperator: true })).toEqual({ id: 'usr_1', role: 'admin', isOperator: true })
  })

  it('an operator with no site role can edit, submit, approve and publish, and take a page offline', async () => {
    const w = world()
    const host = inviteUser(w.ctx, w.operator, { email: 'host@example.org', name: 'Host', role: 'none', isOperator: true }).user
    const op = actorOf(host)
    const handlers = { publish: createPublishHandler(), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }

    // Edits a page an editor started, and approves the editor's own submission.
    const { page } = createPage(w.ctx, w.editor, { title: 'Winter appeal', template: 'campaign' })
    const r = applyPageOps(w.ctx, op, page.id, 0, [{ op: 'add_block', block: { type: 'Hero', props: { heading: 'Keep them warm', image: IMG } } }])
    applyPageOps(w.ctx, op, page.id, r.revision, [{ op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } }])
    const sub = submitPage(w.ctx, w.editor, page.id)
    const { jobId } = approveReview(w.ctx, op, sub.reviewId, { versionId: sub.versionId })
    expect(jobId).toBeTruthy()
    while (await runJobsOnce(w.ctx, handlers)) {}
    expect(getPage(w.ctx, page.id).page.workflowState).toBe('published')

    // Takes it offline again.
    unpublishPage(w.ctx, op, page.id)
    while (await runJobsOnce(w.ctx, handlers)) {}
    expect(getPage(w.ctx, page.id).page.workflowState).toBe('unpublished')
  })

  it('the two-person rule is a site setting and still applies to an operator\'s own submission', () => {
    const w = world()
    const op = actorOf(createUser(w.ctx, { email: 'noc2@example.org', name: 'NOC', role: 'none', isOperator: true, password: 'a-long-test-password' }).user)
    const { page } = createPage(w.ctx, op, { title: 'By the operator', template: 'campaign' })
    const r = applyPageOps(w.ctx, op, page.id, 0, [{ op: 'add_block', block: { type: 'Hero', props: { heading: 'Hi', image: IMG } } }])
    applyPageOps(w.ctx, op, page.id, r.revision, [{ op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } }])
    const sub = submitPage(w.ctx, op, page.id)
    expect(code(() => approveReview(w.ctx, op, sub.reviewId, { versionId: sub.versionId }))).toBe('forbidden')
    w.setSelfApproval(true)
    expect(code(() => approveReview(w.ctx, op, sub.reviewId, { versionId: sub.versionId }))).toBe('ok')
  })

  it('an operator with no site role passes the user-management check too, and manages users', () => {
    const w = world()
    const host = inviteUser(w.ctx, w.operator, { email: 'host@example.org', name: 'Host', role: 'none', isOperator: true }).user
    expect(can(actorOf(host), 'users.manage')).toBe(true)
    expect(code(() => updateUser(w.ctx, actorOf(host), w.editor.id, { role: 'approver' }))).toBe('ok')
    expect(code(() => updateUser(w.ctx, actorOf(host), w.editor.id, { isOperator: true }))).toBe('ok')
  })
})

describe('the operator-only account (no site role)', () => {
  it('only an operator can create or assign it, and it must keep the flag', () => {
    const w = world()
    expect(code(() => inviteUser(w.ctx, w.admin, { email: 'h@example.org', name: 'H', role: 'none', isOperator: true }))).toBe('forbidden')
    expect(code(() => inviteUser(w.ctx, w.operator, { email: 'h@example.org', name: 'H', role: 'none' }))).toBe('validation_failed')
    const host = inviteUser(w.ctx, w.operator, { email: 'h@example.org', name: 'H', role: 'none', isOperator: true }).user
    expect(host.role).toBe('none')
    expect(code(() => updateUser(w.ctx, w.operator, host.id, { isOperator: false }))).toBe('validation_failed')
    expect(code(() => updateUser(w.ctx, w.operator, w.editor.id, { role: 'none' }))).toBe('validation_failed')
    expect(code(() => updateUser(w.ctx, w.admin, w.editor.id, { role: 'none' }))).toBe('forbidden')
    // Giving the host a real role is fine, and any admin can do it.
    expect(code(() => updateUser(w.ctx, w.admin, host.id, { role: 'editor' }))).toBe('ok')
  })

  it('a plain admin still cannot remove their own admin access', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.admin.id, { role: 'editor' }))).toBe('invalid_state')
    expect(code(() => updateUser(w.ctx, w.admin, w.admin.id, { status: 'deactivated' }))).toBe('invalid_state')
  })
})

describe('what an operator does is in the audit log, marked as the operator', () => {
  const events = (w: ReturnType<typeof world>) => w.ctx.db.select().from(auditEvents).all()

  it('edit, publish, take offline and delete are logged with the operator mark; a plain editor\'s are not marked', async () => {
    const w = world()
    const handlers = { publish: createPublishHandler(), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }
    const host = inviteUser(w.ctx, w.operator, { email: 'noc@example.org', name: 'NOC', role: 'none', isOperator: true }).user
    const op = actorOf(host)
    const { page } = createPage(w.ctx, w.editor, { title: 'Offending page', template: 'campaign' })
    const r = applyPageOps(w.ctx, w.editor, page.id, 0, [{ op: 'add_block', block: { type: 'Hero', props: { heading: 'Fine', image: IMG } } }])
    applyPageOps(w.ctx, w.editor, page.id, r.revision, [{ op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } }])
    const editorEdit = events(w).find((e) => e.action === 'page.edited')!
    expect(editorEdit.details).not.toHaveProperty('operator')

    applyPageOps(w.ctx, op, page.id, getPage(w.ctx, page.id).revision, [{ op: 'set_meta', title: 'Edited by NOC' }])
    const sub = submitPage(w.ctx, w.editor, page.id)
    approveReview(w.ctx, op, sub.reviewId, { versionId: sub.versionId })
    while (await runJobsOnce(w.ctx, handlers)) {}
    expect(getPage(w.ctx, page.id).page.workflowState).toBe('published')
    unpublishPage(w.ctx, op, page.id)
    while (await runJobsOnce(w.ctx, handlers)) {}
    binPage(w.ctx, op, page.id)
    const mine = events(w).filter((e) => e.actorId === host.id)
    for (const action of ['page.edited', 'review.approved', 'page.unpublish_requested', 'page.binned']) {
      const row = mine.find((e) => e.action === action)
      expect(row, action).toBeTruthy()
      expect(row!.actorType).toBe('user')
      expect(row!.details, action).toMatchObject({ operator: true })
    }
  })

  it('an operator\'s approval is logged with the operator mark', () => {
    const w = world()
    const op = actorOf(createUser(w.ctx, { email: 'noc@example.org', name: 'NOC', role: 'none', isOperator: true, password: 'a-long-test-password' }).user)
    const { page } = createPage(w.ctx, w.editor, { title: 'Winter appeal', template: 'campaign' })
    const r = applyPageOps(w.ctx, w.editor, page.id, 0, [{ op: 'add_block', block: { type: 'Hero', props: { heading: 'Keep them warm', image: IMG } } }])
    applyPageOps(w.ctx, w.editor, page.id, r.revision, [{ op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } }])
    const sub = submitPage(w.ctx, w.editor, page.id)
    approveReview(w.ctx, op, sub.reviewId, { versionId: sub.versionId })
    const row = events(w).find((e) => e.action === 'review.approved')!
    expect(row.actorId).toBe(op.id)
    expect(row.details).toMatchObject({ operator: true })
  })

  it('granting and clearing the operator flag are their own audit events, by an operator', () => {
    const w = world()
    updateUser(w.ctx, w.operator, w.editor.id, { isOperator: true })
    updateUser(w.ctx, w.operator, w.editor.id, { isOperator: false })
    const out = inviteUser(w.ctx, w.operator, { email: 'host@example.org', name: 'Host', role: 'none', isOperator: true })
    const log = events(w).filter((e) => e.action === 'user.operator_granted' || e.action === 'user.operator_cleared')
    expect(log.map((e) => [e.action, e.targetId, e.actorId])).toEqual([
      ['user.operator_granted', w.editor.id, w.operator.id],
      ['user.operator_cleared', w.editor.id, w.operator.id],
      ['user.operator_granted', out.user.id, w.operator.id],
    ])
    for (const e of log) expect(e.details).toMatchObject({ operator: true })
  })

  it('a refused attempt by a plain admin to grant operator writes nothing and changes nothing', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.admin.id, { isOperator: true }))).toBe('forbidden')
    expect(events(w).filter((e) => e.action.startsWith('user.operator'))).toEqual([])
  })
})
