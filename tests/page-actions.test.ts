// What the builder offers on a page: Take offline, Delete (to the bin) and Restore. The buttons use the same can()
// as the API routes, so a role that the API refuses never sees the button.
import { describe, expect, it } from 'vitest'
import { pageActions } from '../app/utils/page-actions'

const live = { workflowState: 'published' as const, publishedVersionId: 'ver_1', isSystem: false }
const offline = { workflowState: 'unpublished' as const, publishedVersionId: null, isSystem: false }
const draft = { workflowState: 'draft' as const, publishedVersionId: null, isSystem: false }
const roles = ['publisher', 'editor', 'approver', 'admin'] as const

describe('pageActions', () => {
  it('offers Take offline on a live page, and Delete only once it is not live', () => {
    for (const role of roles) {
      const user = { role }
      expect(pageActions(user, live), role).toMatchObject({ takeOffline: true, delete: false, deleteHint: 'Take it offline first.' })
      expect(pageActions(user, offline), role).toMatchObject({ takeOffline: false, delete: true })
      expect(pageActions(user, draft), role).toMatchObject({ takeOffline: false, delete: true })
    }
  })

  it('offers nothing on a system page, or while a publish is running', () => {
    expect(pageActions({ role: 'admin' }, { ...live, isSystem: true })).toMatchObject({ takeOffline: false, delete: false })
    expect(pageActions({ role: 'admin' }, { ...draft, isSystem: true })).toMatchObject({ takeOffline: false, delete: false })
    expect(pageActions({ role: 'publisher' }, { ...live, workflowState: 'approved' as const })).toMatchObject({ takeOffline: false, delete: false })
  })

  it('offers nothing without a user', () => {
    expect(pageActions(null, live)).toMatchObject({ takeOffline: false, delete: false, restore: false })
  })

  it('offers Restore to whoever the API lets restore', () => {
    for (const role of roles) expect(pageActions({ role }, draft).restore, role).toBe(true)
  })
})
