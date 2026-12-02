// The platform operator flag: only an existing operator may set or clear it, and it never carries content rights.
// ADR 0007 and docs/04-gui.md: the operator runs the server and "cannot edit or publish content".
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { users } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import { AppError } from '../server/services/errors'
import { inviteUser, updateUser } from '../server/services/users'
import { can } from '../shared/roles'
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

  it('an editor or approver who is an operator is not an admin: they cannot manage users at all', () => {
    const w = world()
    const asEditor = { ...w.editor, isOperator: true }
    expect(can(asEditor, 'users.manage')).toBe(false)
  })
})

describe('operator status carries no content rights', () => {
  const content = ['page.read', 'page.edit', 'page.submit', 'page.unpublish', 'media.upload', 'review.decide', 'sitePart.edit', 'brand.edit', 'design.css', 'template.edit', 'redirect.manage', 'site.rollback'] as const

  it('the flag alone adds nothing to a role: an operator editor has exactly an editor\'s content rights', () => {
    for (const role of ['editor', 'approver', 'admin'] as const) {
      for (const action of content) expect(can({ role, isOperator: true }, action), `${role} ${action}`).toBe(can({ role, isOperator: false }, action))
    }
  })

  it('an operator-only account (role "none") can run the server but cannot touch any content', () => {
    const host = { role: 'none', isOperator: true } as const
    for (const action of content) expect(can(host, action), action).toBe(false)
    expect(can(host, 'system.read')).toBe(true)
    expect(can(host, 'backups.manage')).toBe(true)
    expect(can(host, 'secrets.write')).toBe(true)
    expect(can(host, 'users.manage')).toBe(false)
    expect(can(host, 'settings.manage')).toBe(false)
  })

  it('a "none" account without the operator flag can do nothing', () => {
    for (const action of [...content, 'system.read', 'backups.manage', 'secrets.write'] as const) expect(can({ role: 'none', isOperator: false }, action), action).toBe(false)
  })

  it('only an operator can create or assign an operator-only account, and it must keep the flag', () => {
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

  it('an admin still cannot remove their own admin access', () => {
    const w = world()
    expect(code(() => updateUser(w.ctx, w.admin, w.admin.id, { role: 'editor' }))).toBe('invalid_state')
    expect(code(() => updateUser(w.ctx, w.admin, w.admin.id, { status: 'deactivated' }))).toBe('invalid_state')
  })
})
