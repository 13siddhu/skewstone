// G12 preview links: the model and service (design approved 3 Dec 2026). The public route is tested separately.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { auditEvents, previewLinks, versions } from '../server/db/schema'
import { applyPageOps, binPage, createPage, requirePage } from '../server/services/pages'
import { publishPage } from '../server/services/publish-now'
import { updateSettings } from '../server/services/settings'
import { updateUser } from '../server/services/users'
import { discardChange } from '../server/services/agent/changes'
import * as G from '../server/services/agent/gateway'
import * as S from '../server/services/agent/schemas'
import {
  checkLink,
  createPreviewLink,
  hashPreviewSecret,
  listPreviewLinks,
  recordPreviewView,
  resolvePreviewLink,
  revokeAllPreviewLinks,
  revokePreviewLink,
} from '../server/services/preview-links'
import { code, drain, SIGNUP, world, type World } from './agent-helpers'

const ORIGIN = 'https://preview.example.org'
const parse = <T extends { parse: (v: unknown) => unknown }>(schema: T, v: unknown) => schema.parse(v) as ReturnType<T['parse']>
const secretOf = (url: string) => url.slice(`${ORIGIN}/s/`.length)

let w: World
beforeEach(async () => {
  process.env.SITEBUILDER_PREVIEW_ORIGIN = ORIGIN
  delete process.env.SITEBUILDER_PREVIEW_LINKS
  w = await world()
  updateSettings(w.ctx, w.admin, { previewLinks: { enabled: true } })
})
afterEach(() => {
  delete process.env.SITEBUILDER_PREVIEW_ORIGIN
  delete process.env.SITEBUILDER_PREVIEW_LINKS
})

function draftPage() {
  const { page } = createPage(w.ctx, w.publisher, { title: 'Winter appeal', template: 'standard' })
  applyPageOps(w.ctx, w.publisher, page.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'Embargoed until Monday' } } }])
  return page.id
}

describe('making a link', () => {
  it('is off until an admin turns it on, and the env switch wins', async () => {
    const pageId = draftPage()
    updateSettings(w.ctx, w.admin, { previewLinks: { enabled: false } })
    expect(await code(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } }))).toBe('invalid_state')
    updateSettings(w.ctx, w.admin, { previewLinks: { enabled: true } })
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    expect(resolvePreviewLink(w.ctx, secretOf(url)).ok).toBe(true)
    process.env.SITEBUILDER_PREVIEW_LINKS = '0'
    expect(resolvePreviewLink(w.ctx, secretOf(url))).toEqual({ ok: false, state: 'ended' })
    expect(await code(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } }))).toBe('invalid_state')
  })

  it('needs a preview address on the server', async () => {
    delete process.env.SITEBUILDER_PREVIEW_ORIGIN
    expect(await code(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: draftPage() } }))).toBe('not_set_up')
  })

  it('stores only a hash of the secret, shows the secret once, and defaults to 7 days', () => {
    const { url, link } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: draftPage() }, label: '  For trustees  ' })
    const secret = secretOf(url)
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const row = w.ctx.db.select().from(previewLinks).where(eq(previewLinks.id, link.id)).get()!
    expect(row.secretHash).toBe(hashPreviewSecret(secret))
    expect(JSON.stringify(row)).not.toContain(secret)
    expect(JSON.stringify(link)).not.toContain(secret)
    expect(link.prefix).toBe(secret.slice(0, 8))
    expect(link.label).toBe('For trustees')
    expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(7 * 86_400_000)
    const logged = w.ctx.db.select().from(auditEvents).where(eq(auditEvents.action, 'preview_link.created')).all()
    expect(logged).toHaveLength(1)
    expect(JSON.stringify(logged)).not.toContain(secret)
  })

  it('needs unpublished changes on the page', async () => {
    expect(await code(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: w.pageId } }))).toBe('invalid_state')
  })

  it('lasts 1 to 30 days and no longer', async () => {
    const pageId = draftPage()
    expect(await code(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId }, days: 31 }))).toBe('validation_failed')
    expect(await code(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId }, days: 0 }))).toBe('validation_failed')
    const { link } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId }, days: 30 })
    expect(Date.parse(link.expiresAt) - Date.parse(link.createdAt)).toBe(30 * 86_400_000)
  })

  it('is for people only: not an agent token, not the assistant', async () => {
    const pageId = draftPage()
    expect(await code(() => createPreviewLink(w.ctx, w.agent.actor, { subject: { type: 'page', id: pageId } }))).toBe('forbidden')
    expect(await code(() => createPreviewLink(w.ctx, { ...w.admin, aiSessionId: 'ais_1' }, { subject: { type: 'page', id: pageId } }))).toBe('forbidden')
  })

  it('pages: whoever can edit the page; agent changes: admins only', async () => {
    const pageId = draftPage()
    expect(createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } }).link.state).toBe('active')
    const r = G.removeLink(w.ctx, w.agent, parse(S.removeLinkInput, { url: SIGNUP, everywhere: true, expected_matches: 3, reason: 'Event cancelled' }) as never) as any
    expect(await code(() => createPreviewLink(w.ctx, w.editor, { subject: { type: 'change', id: r.change.id } }))).toBe('forbidden')
    expect(createPreviewLink(w.ctx, w.admin, { subject: { type: 'change', id: r.change.id } }).link.state).toBe('active')
  })
})

describe('pinned drafts (design D2)', () => {
  it('keeps showing the version that was shared while the draft moves on, and says there is a newer one', () => {
    const pageId = draftPage()
    const pinnedId = requirePage(w.ctx, pageId).draftVersionId!
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    expect(w.ctx.db.select().from(versions).where(eq(versions.id, pinnedId)).get()!.sealed).toBe(true)
    applyPageOps(w.ctx, w.publisher, pageId, 1, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'Not for outsiders yet' } } }])
    const after = requirePage(w.ctx, pageId).draftVersionId!
    expect(after).not.toBe(pinnedId)
    expect(JSON.stringify(w.ctx.db.select().from(versions).where(eq(versions.id, pinnedId)).get()!.doc)).not.toContain('Not for outsiders yet')
    const r = resolvePreviewLink(w.ctx, secretOf(url))
    expect(r.ok && r.link.pinned[0]!.versionId).toBe(pinnedId)
    expect(r.ok && r.newerDraft).toBe(true)
  })
})

describe('when a link stops working', () => {
  it('after it expires', () => {
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: draftPage() }, days: 1 })
    w.clock.advance(86_400_000 - 1)
    expect(resolvePreviewLink(w.ctx, secretOf(url)).ok).toBe(true)
    w.clock.advance(1)
    expect(resolvePreviewLink(w.ctx, secretOf(url))).toEqual({ ok: false, state: 'expired' })
  })

  it('when the page goes live, and then it points at the live page', async () => {
    const pageId = draftPage()
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    publishPage(w.ctx, w.publisher, pageId)
    await drain(w)
    const r = resolvePreviewLink(w.ctx, secretOf(url))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.state).toBe('live')
    expect(!r.ok && r.livePath).toBe(requirePage(w.ctx, pageId).publishedPath)
  })

  it('when an agent change is published, discarded or undone', async () => {
    const r = G.removeLink(w.ctx, w.agent, parse(S.removeLinkInput, { url: SIGNUP, everywhere: true, expected_matches: 3, reason: 'Event cancelled' }) as never) as any
    const { url } = createPreviewLink(w.ctx, w.admin, { subject: { type: 'change', id: r.change.id } })
    expect(resolvePreviewLink(w.ctx, secretOf(url)).ok).toBe(true)
    G.publishChange(w.ctx, w.agent, { change_id: r.change.id })
    await drain(w)
    const live = resolvePreviewLink(w.ctx, secretOf(url))
    expect(!live.ok && live.state).toBe('live')

    const r2 = G.editText(w.ctx, w.agent, parse(S.editTextInput, { path: '/events', find: 'Join us', replace: 'Come along', reason: 'Wording' }) as never) as any
    const second = createPreviewLink(w.ctx, w.admin, { subject: { type: 'change', id: r2.change.id } })
    discardChange(w.ctx, w.agent, r2.change.id)
    expect(resolvePreviewLink(w.ctx, secretOf(second.url))).toEqual({ ok: false, state: 'ended' })
  })

  it('when the page is moved to the bin', () => {
    const pageId = draftPage()
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    binPage(w.ctx, w.publisher, pageId)
    expect(resolvePreviewLink(w.ctx, secretOf(url))).toEqual({ ok: false, state: 'ended' })
  })

  it('when the person who made it is deactivated or loses the right', () => {
    const pageId = draftPage()
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    updateUser(w.ctx, w.admin, w.publisher.id, { status: 'deactivated' })
    expect(resolvePreviewLink(w.ctx, secretOf(url))).toEqual({ ok: false, state: 'ended' })
    updateUser(w.ctx, w.admin, w.publisher.id, { status: 'active' })
    expect(resolvePreviewLink(w.ctx, secretOf(url)).ok).toBe(true)

    const r = G.removeLink(w.ctx, w.agent, parse(S.removeLinkInput, { url: SIGNUP, everywhere: true, expected_matches: 3, reason: 'Event cancelled' }) as never) as any
    const change = createPreviewLink(w.ctx, w.admin2, { subject: { type: 'change', id: r.change.id } })
    updateUser(w.ctx, w.admin, w.admin2.id, { role: 'editor' })
    expect(resolvePreviewLink(w.ctx, secretOf(change.url))).toEqual({ ok: false, state: 'ended' })
  })

  it('when the maker or an admin revokes it, but not someone else', async () => {
    const pageId = draftPage()
    const a = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    expect(await code(() => revokePreviewLink(w.ctx, w.editor, a.link.id))).toBe('forbidden')
    expect(revokePreviewLink(w.ctx, w.publisher, a.link.id).state).toBe('revoked')
    expect(resolvePreviewLink(w.ctx, secretOf(a.url))).toEqual({ ok: false, state: 'revoked' })
    const b = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    expect(revokePreviewLink(w.ctx, w.admin, b.link.id).state).toBe('revoked')
  })

  it('all at once, by an admin', async () => {
    const pageId = draftPage()
    const links = [1, 2, 3].map(() => createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } }))
    expect(await code(() => revokeAllPreviewLinks(w.ctx, w.editor))).toBe('forbidden')
    expect(revokeAllPreviewLinks(w.ctx, w.admin)).toEqual({ revoked: 3 })
    for (const l of links) expect(resolvePreviewLink(w.ctx, secretOf(l.url)).ok).toBe(false)
  })

  it('unknown, malformed and wrong secrets all look the same', () => {
    createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: draftPage() } })
    for (const s of ['', 'x', 'A'.repeat(43), '../../etc/passwd', 'A'.repeat(500)]) expect(resolvePreviewLink(w.ctx, s)).toEqual({ ok: false, state: 'ended' })
  })
})

describe('views and lists', () => {
  it('counts views and logs only the first, with no visitor address', () => {
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: draftPage() } })
    for (let i = 0; i < 3; i++) {
      const r = resolvePreviewLink(w.ctx, secretOf(url))
      if (r.ok) recordPreviewView(w.ctx, r.link)
    }
    const r = resolvePreviewLink(w.ctx, secretOf(url))
    expect(r.ok && r.link.viewCount).toBe(3)
    expect(w.ctx.db.select().from(auditEvents).where(eq(auditEvents.action, 'preview_link.first_view')).all()).toHaveLength(1)
  })

  it('lists a page\'s links for anyone who can share it, never with the secret', async () => {
    const pageId = draftPage()
    const { url } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId } })
    const list = listPreviewLinks(w.ctx, w.editor, { type: 'page', id: pageId })
    expect(list).toHaveLength(1)
    expect(list[0]!.createdBy.name).toBe('pat')
    expect(JSON.stringify(list)).not.toContain(secretOf(url))
    expect(await code(() => listPreviewLinks(w.ctx, w.agent.actor, { type: 'page', id: pageId }))).toBe('forbidden')
  })

  it('reports the state of each link', () => {
    const pageId = draftPage()
    const { link } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: pageId }, days: 1 })
    w.clock.advance(2 * 86_400_000)
    const row = w.ctx.db.select().from(previewLinks).where(eq(previewLinks.id, link.id)).get()!
    expect(checkLink(w.ctx, row)).toEqual({ ok: false, state: 'expired' })
    expect(listPreviewLinks(w.ctx, w.publisher, { type: 'page', id: pageId })[0]!.state).toBe('expired')
  })
})
