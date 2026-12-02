// update_soul over HTTP: it applies at once, as the token's owner (no proposals since 2 Dec 2026). Own server: the shared API server does not turn the gateway on.
// The orchestrator runs this file (npm run test:api). It is not part of the unit vitest run.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from './client'
import { ADMIN_EMAIL, PASSWORD, lastEmail, startServer, tokenFrom, type TestServer } from './server'

let server: TestServer
let admin: Client
let editor: Client
let draftSecret = ''
let draftId = ''
let readSecret = ''
let denySecret = ''

const MARKER = 'ZEBRA-PERSONALITY-MARKER'
const REASON = 'The owner asked for a warmer, shorter voice.'

const agent = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
  fetch(`${server.baseUrl}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${init.token ?? draftSecret}` },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
const json = async (r: Response) => ({ status: r.status, body: (await r.json().catch(() => null)) as any })
const rest = (path: string, init?: Parameters<typeof agent>[1]) => agent(`/agent/v1${path}`, init).then(json)
const mcp = async (token: string, name: string, args: unknown) =>
  json(await agent('/agent/mcp', { method: 'POST', token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } }))

async function resetSoul() {
  const current = await admin.get('/settings/soul')
  if (!current.body.isDefault) expect((await admin.put('/settings/soul', { text: current.body.defaultText })).status).toBe(200)
}

beforeAll(async () => {
  server = await startServer({ SITEBUILDER_AGENT_GATEWAY: '1' })
  admin = new Client(server.baseUrl)
  await admin.login(ADMIN_EMAIL, PASSWORD)
  const invite = await admin.post('/users', { email: 'editor@example.org', name: 'Asha', role: 'editor' })
  expect(invite.status).toBe(200)
  let token = ''
  for (let i = 0; i < 100 && !token; i++) {
    await new Promise((res) => setTimeout(res, 100))
    try {
      token = tokenFrom(lastEmail(server.outbox, 'editor@example.org').text)
    } catch {}
  }
  expect(token).toBeTruthy()
  expect((await new Client(server.baseUrl).post('/auth/invite/accept', { token, name: 'Asha', password: PASSWORD })).status).toBe(200)
  editor = new Client(server.baseUrl)
  await editor.login('editor@example.org', PASSWORD)

  const draft = await admin.post('/agent/tokens', { name: 'Drafter', access: 'draft', rules: [] })
  draftSecret = draft.body.secret
  draftId = draft.body.token.id
  const reader = await admin.post('/agent/tokens', { name: 'Reader', access: 'read', rules: [] })
  readSecret = reader.body.secret
  const deny = await admin.post('/agent/tokens', { name: 'Deny all', access: 'draft', rules: [{ label: 'Nothing', actions: '*', result: 'deny' }] })
  denySecret = deny.body.secret
})

afterAll(async () => {
  await server?.stop()
})

describe('update_soul over the gateway', () => {
  it('applies over REST and MCP, as the owner, and get_site shows it', async () => {
    await resetSoul()
    const applied = await rest('/soul', { method: 'POST', body: { text: `Be warm and brief. ${MARKER}`, reason: REASON } })
    expect(applied.status).toBe(200)
    expect(applied.body).toMatchObject({ is_default: false })
    expect(applied.body.status).toBeUndefined()
    expect((await admin.get('/settings/soul')).body.text).toContain(MARKER)

    const viaMcp = await mcp(draftSecret, 'update_soul', { text: 'Be warm and brief over MCP.', reason: REASON })
    expect(viaMcp.status).toBe(200)
    expect(viaMcp.body.result.isError).toBe(false)
    expect((await admin.get('/settings/soul')).body.text).toBe('Be warm and brief over MCP.')

    const site = await rest('/site')
    expect(site.body.personality).toContain('Be warm and brief over MCP.')
    expect(site.body.soul_proposal).toBeUndefined()
  })

  it('audits the token and the owner, and keeps the text out of the audit log', async () => {
    await resetSoul()
    expect((await rest('/soul', { method: 'POST', body: { text: `Audited voice. ${MARKER}`, reason: REASON } })).status).toBe(200)
    const me = await admin.get('/auth/me')
    const audit = await admin.get('/audit?pageSize=100')
    const event = audit.body.items.find((e: { action: string; actorType: string }) => e.action === 'settings.soul.updated' && e.actorType === 'agent')
    expect(event.actorId).toBe(me.body.user.id)
    expect(event.details.agent.tokenId).toBe(draftId)
    expect(JSON.stringify(audit.body)).not.toContain(MARKER)
    await resetSoul()
  })

  it('refuses a read token, a short reason, text over the budgets, and a deny-all token, and changes nothing', async () => {
    await resetSoul()
    const read = await rest('/soul', { method: 'POST', token: readSecret, body: { text: 'Be warm and brief.', reason: REASON } })
    expect(read.status).toBe(403)
    expect(read.body.error.code).toBe('forbidden')

    const short = await rest('/soul', { method: 'POST', body: { text: 'Be warm and brief.', reason: 'no' } })
    expect(short.status).toBe(400)
    expect(short.body.error.code).toBe('validation_failed')

    const raw = await rest('/soul', { method: 'POST', body: { text: 'a'.repeat(200_001), reason: REASON } })
    expect(raw.status).toBe(400)
    expect(raw.body.error.message).toContain('200001')
    expect(raw.body.error.message).toContain('200,000')

    const stripped = await rest('/soul', { method: 'POST', body: { text: 'b'.repeat(48_001), reason: REASON } })
    expect(stripped.status).toBe(400)
    expect(stripped.body.error.message).toContain('48001')
    expect(stripped.body.error.message).toContain('48,000')

    const denied = await rest('/soul', { method: 'POST', token: denySecret, body: { text: 'Be warm and brief.', reason: REASON } })
    expect(denied.status).toBe(403)
    expect(denied.body.error.code).toBe('rule_denied')
    expect((await admin.get('/settings/soul')).body.isDefault).toBe(true)
  })
})

describe('old proposals', () => {
  it('stay a person\'s to decide: an editor is refused, and a bearer token on the admin route is refused', async () => {
    expect((await editor.get('/settings/soul/proposals')).status).toBe(403)
    expect((await editor.post('/settings/soul/proposals/slp_missing/approve', {})).status).toBe(403)
    expect((await editor.post('/settings/soul/proposals/slp_missing/reject', {})).status).toBe(403)
    expect((await admin.post('/settings/soul/proposals/slp_missing/approve', {})).status).toBe(404)
    const bearer = await fetch(`${server.baseUrl}/api/v1/settings/soul/proposals/slp_missing/approve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${draftSecret}`, 'content-type': 'application/json', origin: server.baseUrl },
      body: '{}',
    })
    expect(bearer.status).toBe(401)
  })
})
