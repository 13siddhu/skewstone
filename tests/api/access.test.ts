import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startServer, type TestServer } from './server'

// A second server with Cloudflare Access switched on. Valid tokens are covered by tests/access.test.ts;
// here we check that the server refuses requests without one, and still answers health checks.
let server: TestServer

beforeAll(async () => {
  server = await startServer({ SITEBUILDER_ACCESS_AUD: 'test-aud', SITEBUILDER_ACCESS_TEAM_DOMAIN: 'example-team' })
})
afterAll(async () => {
  await server?.stop()
})

describe('Cloudflare Access over HTTP', () => {
  it('blocks requests without a valid Access token', async () => {
    expect((await fetch(`${server.baseUrl}/api/health`)).status).toBe(200)
    const r = await fetch(`${server.baseUrl}/api/v1/pages`)
    expect(r.status).toBe(403)
    expect(await r.json()).toEqual({ error: { code: 'forbidden', message: 'Sign in through Cloudflare Access first.' } })
    expect((await fetch(`${server.baseUrl}/api/v1/auth/me`, { headers: { 'cf-access-jwt-assertion': 'forged.token.here' } })).status).toBe(403)
    expect((await fetch(`${server.baseUrl}/`)).status).toBe(403)
  })

  it('lets preview-link requests marked by the preview host through, and nothing else', async () => {
    const dead = `${server.baseUrl}/s/${'A'.repeat(43)}`
    const marked = await fetch(dead, { headers: { 'x-skewstone-surface': 'preview' } })
    expect(marked.status).toBe(404)
    expect(await marked.text()).toContain('This preview link has ended')
    expect(marked.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive')
    expect((await fetch(dead)).status).toBe(403)
    expect((await fetch(`${server.baseUrl}/api/v1/pages`, { headers: { 'x-skewstone-surface': 'preview' } })).status).toBe(403)
    expect((await fetch(`${server.baseUrl}/`, { headers: { 'x-skewstone-surface': 'preview' } })).status).toBe(403)
  })

  it('refuses to start with only one of the two Access settings', async () => {
    await expect(startServer({ SITEBUILDER_ACCESS_AUD: 'test-aud', SITEBUILDER_ACCESS_TEAM_DOMAIN: '' }, { seed: false })).rejects.toThrow(/SITEBUILDER_ACCESS_TEAM_DOMAIN/)
  })

  it('starts in production without Access and serves the sign-in page', async () => {
    const plain = await startServer()
    try {
      expect((await fetch(`${plain.baseUrl}/login`)).status).toBe(200)
    } finally {
      await plain.stop()
    }
  })
})
