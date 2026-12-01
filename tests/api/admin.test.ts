import sharp from 'sharp'
import { beforeAll, describe, expect, inject, it } from 'vitest'
import { Client } from './client'

const baseUrl = inject('baseUrl')
const users = inject('users')
const editor = new Client(baseUrl)
const approver = new Client(baseUrl)
const admin = new Client(baseUrl)

beforeAll(async () => {
  await editor.login(users.editor, users.password)
  await approver.login(users.approver, users.password)
  await admin.login(users.admin, users.password)
})

describe('settings, secrets, redirects, memory, system', () => {
  it('settings are admin only and validated', async () => {
    expect((await approver.get('/settings')).status).toBe(403)
    const bad = await admin.patch('/settings', { tracking: { ga4: 'UA-123' } })
    expect(bad.status).toBe(400)
    expect(bad.body.error.fields[0].path).toBe('tracking.ga4')
    // The workflow settings went with the approval workflow (2 Dec 2026).
    expect((await admin.patch('/settings', { workflow: { selfApproval: false } })).status).toBe(400)
    const ok = await admin.patch('/settings', { tracking: { ga4: 'G-ABC123XYZ' } })
    expect(ok.body.settings.tracking.ga4).toBe('G-ABC123XYZ')
    const ai = await admin.patch('/settings', { ai: { provider: 'openai', model: 'gpt-4o', monthlyCapPence: 1500, sessionCapPence: 100, requestCapPence: 25, enabled: false } })
    expect(ai.status).toBe(200)
    expect(ai.body.settings.ai).toMatchObject({ provider: 'openai', model: 'gpt-4o', monthlyCapPence: 1500, enabled: false })
    const restored = await admin.patch('/settings', { ai: { provider: 'xai', model: 'grok-4', monthlyCapPence: 2000, sessionCapPence: 200, requestCapPence: 50, enabled: false } })
    expect(restored.status).toBe(200)
  })

  it('personality is admin only and stays inside the character limit', async () => {
    expect((await editor.get('/settings/soul')).status).toBe(403)
    expect((await editor.put('/settings/soul', { text: 'no' })).status).toBe(403)
    const first = await admin.get('/settings/soul')
    expect(first.status).toBe(200)
    expect(first.body.isDefault).toBe(true)
    expect(first.body.strippedLength).toBeLessThan(first.body.limit)
    expect(first.body.text).toContain('Write in plain English, with British spelling.')
    const custom = await admin.put('/settings/soul', { text: 'Warm and brief.\n\nWrite in plain English, with British spelling.' })
    expect(custom.status).toBe(200)
    expect(custom.body.isDefault).toBe(false)
    const again = await admin.get('/settings/soul')
    expect(again.body.isDefault).toBe(false)
    expect(again.body.text).toBe(custom.body.text)
    const reset = await admin.put('/settings/soul', { text: first.body.text })
    expect(reset.status).toBe(200)
    expect(reset.body.isDefault).toBe(true)
    const refused = await admin.put('/settings/soul', { text: 'a'.repeat(48_001) })
    expect(refused.status).toBe(400)
    expect(refused.body.error.code).toBe('validation_failed')
    expect(refused.body.error.message).toContain('48,000')
    expect(refused.body.error.message).toContain('48001')
    const after = await admin.get('/settings/soul')
    expect(after.body.isDefault).toBe(true)
    expect(after.body.text).toBe(first.body.text)
  })

  it('lets an admin test the assistant connection, but not an editor, and never returns the key', async () => {
    expect((await editor.post('/settings/ai/test', {})).status).toBe(403)
    const settings = await admin.get('/settings')
    expect(settings.status).toBe(200)
    expect(JSON.stringify(settings.body)).not.toContain('not-a-real-key')
    expect(settings.body.xaiOauth).toEqual({ enabled: false, connected: false, account: null })
    expect((await admin.post('/settings/ai/xai/start', {})).status).toBe(404)
    expect((await editor.post('/settings/ai/xai/start', {})).status).toBe(404)
  })

  it('secrets are write-only', async () => {
    expect((await approver.put('/settings/secrets/ai_api_key', { value: 'x' })).status).toBe(403)
    expect((await admin.put('/settings/secrets/ai_api_key', { value: 'not-a-real-key' })).status).toBe(200)
    const s = await admin.get('/settings')
    expect(s.body.secretsSet.ai_api_key).toBe(true)
    expect(JSON.stringify(s.body)).not.toContain('not-a-real-key')
  })

  it('Google Workspace is how v1 sends mail; SMTP passwords are not accepted', async () => {
    expect((await admin.put('/settings/secrets/smtp_password', { value: 'an-app-password' })).status).toBe(404)
    expect((await editor.post('/settings/mail/google/start', {})).status).toBe(403)
    expect((await admin.post('/settings/mail/google/start', {})).status).toBe(503)
    const secret = await admin.put('/settings/secrets/google_oauth_client_secret', { value: 'fake-client-secret' })
    expect(secret.status).toBe(200)
    const patched = await admin.patch('/settings', { mail: { googleClientId: '123.apps.googleusercontent.com', from: 'noreply@example.org' } })
    expect(patched.status).toBe(200)
    expect(patched.body.mail.from).toBe('noreply@example.org')
    expect(patched.body.mail.googleConnected).toBe(false)
    expect(JSON.stringify(patched.body)).not.toContain('fake-client-secret')
    const start = await admin.post('/settings/mail/google/start', {})
    expect(start.status).toBe(200)
    expect(start.body.url).toContain('accounts.google.com')
    expect(start.body.url).toContain('gmail.send')
    const test = await admin.post('/settings/mail/test', { to: users.admin })
    expect(test.status).toBe(200)
    expect(test.body.to).toBe(users.admin)
  })

  it('redirects', async () => {
    const r = await approver.post('/redirects', { fromPath: '/old-donate', toPath: '/donate' })
    expect(r.status).toBe(200)
    expect((await approver.post('/redirects', { fromPath: '/donate', toPath: '/old-donate' })).status).toBe(400)
    expect((await editor.post('/redirects', { fromPath: '/x', toPath: '/y' })).status).toBe(403)
    expect((await approver.del(`/redirects/${r.body.id}`)).status).toBe(200)
  })

  it('memory', async () => {
    expect((await editor.post('/memory', { scope: 'site', text: 'We are a rescue.' })).status).toBe(403)
    const site = await admin.post('/memory', { scope: 'site', text: "Always say 'rescue', never 'shelter'." })
    const mine = await editor.post('/memory', { scope: 'user', text: 'Short headlines please.' })
    const list = (await editor.get('/memory')).body.items.map((m: { id: string }) => m.id)
    expect(list).toEqual(expect.arrayContaining([site.body.entry.id, mine.body.entry.id]))
    expect((await approver.get('/memory')).body.items.map((m: { id: string }) => m.id)).not.toContain(mine.body.entry.id)
    expect((await approver.del(`/memory/${mine.body.entry.id}`)).status).toBe(404)
  })

  it('system status is for operators', async () => {
    expect((await approver.get('/system')).status).toBe(403)
    const s = await admin.get('/system')
    expect(s.status).toBe(200)
    expect(s.body.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(s.body.databaseBytes).toBeGreaterThan(0)
  })

  it('audit log records what happened', async () => {
    const a = await admin.get('/audit?pageSize=100')
    const actions = a.body.items.map((e: { action: string }) => e.action)
    expect(actions).toEqual(expect.arrayContaining(['auth.login', 'settings.updated', 'secret.updated']))
  })
})

describe('media over HTTP', () => {
  it('uploads, makes renditions, serves them to signed-in users, and refuses non-images', async () => {
    const png = await sharp({ create: { width: 800, height: 500, channels: 3, background: '#3a7' } }).png().toBuffer()
    const form = new FormData()
    form.append('file', new Blob([png], { type: 'image/png' }), 'field.png')
    const up = await editor.req('POST', '/media', undefined, { form })
    expect(up.status).toBe(200)
    expect((await editor.job(up.body.jobId)).state).toBe('done')
    const item = await editor.get(`/media/${up.body.media.id}`)
    expect(item.body.media.status).toBe('ready')
    const name = item.body.renditions.find((n: string) => n.endsWith('-640.webp'))
    const file = await editor.get(`/media/${up.body.media.id}/files/${name}`)
    expect(file.status).toBe(200)
    expect((await sharp(Buffer.from(file.body as ArrayBuffer)).metadata()).width).toBe(640)
    expect((await new Client(baseUrl).get(`/media/${up.body.media.id}/files/${name}`)).status).toBe(401)
    expect((await editor.get(`/media/${up.body.media.id}/files/..%2F..%2Fsitebuilder.db`)).status).toBe(404)

    const fake = new FormData()
    fake.append('file', new Blob([Buffer.from('<?php echo 1; ?>')], { type: 'image/png' }), 'shell.png')
    expect((await editor.req('POST', '/media', undefined, { form: fake })).status).toBe(400)

    expect((await editor.patch(`/media/${up.body.media.id}`, { alt: 'A green field' })).body.media.alt).toBe('A green field')
  })
})

describe('assistant sessions over HTTP', () => {
  it('starts, says the model is not on yet, and cancels', async () => {
    const status = await editor.get('/ai/status')
    expect(status.status).toBe(200)
    expect(status.body.enabled).toBe(false)
    expect(status.body.available).toBe(false)
    expect(status.body.reason).toBe('off')
    expect(status.body.message).toMatch(/isn't switched on yet/)

    const page = (await editor.post('/pages', { title: 'News', template: 'standard' })).body.page
    const s = await editor.post('/ai/sessions', { taskType: 'page_edit', targetId: page.id })
    expect(s.status).toBe(200)
    const again = await editor.post('/ai/sessions', { taskType: 'page_edit', targetId: page.id })
    expect(again.body.session.id).toBe(s.body.session.id)
    const history = await editor.get(`/ai/sessions/${s.body.session.id}`)
    expect(history.status).toBe(200)
    expect(history.body.messages).toEqual([])
    const m = await editor.post(`/ai/sessions/${s.body.session.id}/messages`, { text: 'hello' })
    expect(m.status).toBe(503)
    expect(m.body.error.code).toBe('ai_unavailable')
    expect((await approver.post(`/ai/sessions/${s.body.session.id}/cancel`)).status).toBe(404)
    expect((await editor.post(`/ai/sessions/${s.body.session.id}/cancel`)).body.session.state).toBe('ended')
    expect((await editor.post('/ai/sessions', { taskType: 'brand_design', targetId: 'brd_x' })).status).toBe(403)
  })
})


describe('brand pack over HTTP', () => {
  it('lets an admin change the menu look and colours, and forbids an editor', async () => {
    const current = await admin.get('/brand')
    expect(current.status).toBe(200)
    expect(current.body.doc.menuStyle).toBe('simple')
    expect((await editor.post('/brand/ops', { baseRevision: current.body.revision, ops: [{ op: 'replace', doc: current.body.doc }] })).status).toBe(403)
    const doc = { ...current.body.doc, menuStyle: 'hamburger', tokens: { ...current.body.doc.tokens, accent: '#113399' } }
    const saved = await admin.post('/brand/ops', { baseRevision: current.body.revision, ops: [{ op: 'replace', doc }] })
    expect(saved.status).toBe(200)
    expect(saved.body.doc.menuStyle).toBe('hamburger')
    // Was submit -> in_review. Now the admin publishes the look alone; an editor cannot.
    expect((await editor.post('/brand/publish', { note: 'New look' })).status).toBe(403)
    const sub = await admin.post('/brand/publish', { note: 'New look' })
    expect(sub.status).toBe(200)
    await admin.job(sub.body.jobId)
    expect((await admin.get('/brand')).body.pack.workflowState).toBe('published')
  })
})


describe('page types over HTTP', () => {
  // Was "lets an admin change rules and forbids an editor" (submit -> in_review). Editors edit, create and publish page
  // types since 2 Dec 2026; publishers cannot (unit tests: usecase-can-or-cannot, templates).
  it('lets an editor change, publish and create page types', async () => {
    const list = await admin.get('/templates')
    expect(list.status).toBe(200)
    const campaign = list.body.items.find((t: { key: string }) => t.key === 'campaign')
    expect(campaign).toBeTruthy()
    const current = await admin.get(`/templates/${campaign.id}`)
    expect(current.status).toBe(200)
    expect(current.body.doc.requiredBlocks).toContain('DonationEmbed')
    const doc = { ...current.body.doc, requiredBlocks: ['Hero'] }
    const saved = await editor.post(`/templates/${campaign.id}/ops`, { baseRevision: current.body.revision, ops: [{ op: 'replace', doc }] })
    expect(saved.status).toBe(200)
    expect(saved.body.doc.requiredBlocks).toEqual(['Hero'])
    const sub = await editor.post(`/templates/${campaign.id}/publish`, { note: 'Relax the campaign rules' })
    expect(sub.status).toBe(200)
    await editor.job(sub.body.jobId)
    expect((await admin.get(`/templates/${campaign.id}`)).body.template.workflowState).toBe('published')
    const created = await admin.post('/templates', { key: 'briefing', rules: { label: 'Briefing', allowedBlocks: ['RichText'] } })
    expect(created.status).toBe(200)
    expect((await editor.post('/templates', { key: 'other', rules: { label: 'Other', allowedBlocks: ['RichText'] } })).status).toBe(200)
  })
})
