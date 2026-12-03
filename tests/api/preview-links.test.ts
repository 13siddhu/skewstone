import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from './client'
import { ADMIN_EMAIL, PASSWORD, startServer, type TestServer } from './server'

// G12 preview links end to end: make one in the builder API, open it as the preview host (nginx's mark), end it.
let server: TestServer
let admin: Client

beforeAll(async () => {
  server = await startServer({ SITEBUILDER_PREVIEW_ORIGIN: 'https://preview.example.org' })
  admin = new Client(server.baseUrl)
  await admin.login(ADMIN_EMAIL, PASSWORD)
})
afterAll(async () => {
  await server?.stop()
})

const para = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const asPreviewHost = (path: string, init: RequestInit = {}) => fetch(`${server.baseUrl}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), 'x-skewstone-surface': 'preview' } })

describe('preview links over HTTP', () => {
  it('are off until an admin turns them on, then share a pinned draft and end on request', async () => {
    const page = (await admin.post('/pages', { title: 'Embargoed appeal', template: 'standard' })).body.page
    await admin.post(`/pages/${page.id}/ops`, { baseRevision: 0, ops: [{ op: 'add_block', block: { type: 'RichText', props: { content: para('Not public until Monday.') } } }] })

    const off = await admin.post('/preview-links', { subjectType: 'page', subjectId: page.id })
    expect(off.status).toBe(409)
    expect((await admin.get('/preview-links/status')).body).toEqual({ enabled: false, serverOff: false, configured: true })

    expect((await admin.patch('/settings', { previewLinks: { enabled: true } })).status).toBe(200)
    const made = await admin.post('/preview-links', { subjectType: 'page', subjectId: page.id, days: 7, label: 'Trustees' })
    expect(made.status).toBe(200)
    const url = made.body.url as string
    expect(url).toMatch(/^https:\/\/preview\.example\.org\/s\/[A-Za-z0-9_-]{43}$/)
    const path = new URL(url).pathname

    const list = await admin.get(`/preview-links?subjectType=page&subjectId=${page.id}`)
    expect(list.body.links).toHaveLength(1)
    expect(JSON.stringify(list.body)).not.toContain(path.slice(3))

    // As the preview host: the draft, read only, with no cookie set and strict headers.
    const shared = await asPreviewHost(path)
    expect(shared.status).toBe(200)
    const html = await shared.text()
    expect(html).toContain('Not public until Monday.')
    expect(html).toContain('Draft preview, not live.')
    expect(shared.headers.get('set-cookie')).toBeNull()
    expect(shared.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(shared.headers.get('cache-control')).toBe('private, no-store')
    expect((await asPreviewHost(`${path}/a/header.js`)).status).toBe(200)
    expect((await asPreviewHost(path, { method: 'POST' })).status).toBe(404)

    // Not on the builder host (no mark), even with the builder session.
    expect((await fetch(`${server.baseUrl}${path}`)).status).toBe(404)

    const ended = await admin.del(`/preview-links/${list.body.links[0].id}`)
    expect(ended.body.link.state).toBe('revoked')
    const dead = await asPreviewHost(path)
    expect(dead.status).toBe(404)
    expect(await dead.text()).not.toContain('Not public until Monday.')
  })

  it('an admin can end every link at once', async () => {
    const page = (await admin.post('/pages', { title: 'Another draft', template: 'standard' })).body.page
    await admin.post(`/pages/${page.id}/ops`, { baseRevision: 0, ops: [{ op: 'add_block', block: { type: 'RichText', props: { content: para('Draft words.') } } }] })
    const a = (await admin.post('/preview-links', { subjectType: 'page', subjectId: page.id })).body.url as string
    const all = await admin.post('/preview-links/revoke-all', {})
    expect(all.body.revoked).toBeGreaterThanOrEqual(1)
    expect((await asPreviewHost(new URL(a).pathname)).status).toBe(404)
  })
})
