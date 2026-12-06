import { beforeAll, describe, expect, inject, it } from 'vitest'
import { Client } from './client'

const baseUrl = inject('baseUrl')
const users = inject('users')
const editor = new Client(baseUrl)
const publisher = new Client(baseUrl)
const admin = new Client(baseUrl)

beforeAll(async () => {
  await editor.login(users.editor, users.password)
  await publisher.login(users.publisher, users.password)
  await admin.login(users.admin, users.password)
})

describe('embeds over HTTP', () => {
  it('lets an editor register a Vimeo embed and delete it, and refuses a bad generic iframe', async () => {
    const before = await admin.get('/settings')
    expect(before.status).toBe(200)
    const hosts = before.body.settings.choices?.embedHosts ?? []
    const anyHost = before.body.settings.choices?.embedAnyHost ?? false
    try {
      expect((await publisher.post('/embeds', { provider: 'vimeo', name: 'No', config: { videoId: '76979871' } })).status).toBe(403)
      const created = await editor.post('/embeds', { provider: 'vimeo', name: 'API film', config: { videoId: 'https://vimeo.com/76979871' } })
      expect(created.status).toBe(200)
      expect(created.body.id).toMatch(/^emb_/)
      const list = await editor.get('/embeds')
      expect(list.status).toBe(200)
      expect(list.body.items.some((item: { id: string }) => item.id === created.body.id)).toBe(true)
      expect(list.body.allowedProviders).toContain('vimeo')
      const http = await editor.post('/embeds', { provider: 'iframe', name: 'Bad', config: { url: 'http://example.com/a' } })
      expect(http.status).toBe(400)
      const unlisted = await editor.post('/embeds', { provider: 'iframe', name: 'Other', config: { url: 'https://not-on-the-list.example/a' } })
      expect(unlisted.status).toBe(400)
      const removed = await editor.del(`/embeds/${created.body.id}`)
      expect(removed.status).toBe(200)
      const after = await editor.get('/embeds')
      expect(after.body.items.some((item: { id: string }) => item.id === created.body.id)).toBe(false)
    } finally {
      await admin.patch('/settings', { choices: { embedHosts: hosts, embedAnyHost: anyHost } })
    }
  })
})
