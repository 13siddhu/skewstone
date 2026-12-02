// The operator flag over HTTP, on its own server so the extra user does not show in the shared server's user list.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from './client'
import { ADMIN_EMAIL, lastEmail, PASSWORD, startServer, tokenFrom, type TestServer } from './server'

let server: TestServer
let operator: Client
let plain: Client
let plainId = ''
const PLAIN_EMAIL = 'plain-admin@example.org'

beforeAll(async () => {
  server = await startServer()
  operator = new Client(server.baseUrl)
  await operator.login(ADMIN_EMAIL, PASSWORD)
  expect((await operator.post('/users', { email: PLAIN_EMAIL, name: 'Plain Admin', role: 'admin' })).status).toBe(200)
  let token = ''
  for (let i = 0; i < 100 && !token; i++) {
    await new Promise((res) => setTimeout(res, 100))
    try {
      token = tokenFrom(lastEmail(server.outbox, PLAIN_EMAIL).text)
    } catch {}
  }
  plain = new Client(server.baseUrl)
  expect((await plain.post('/auth/invite/accept', { token, name: 'Plain Admin', password: PASSWORD })).status).toBe(200)
  await plain.login(PLAIN_EMAIL, PASSWORD)
  const me = (await plain.get('/auth/me')).body.user
  expect(me).toMatchObject({ role: 'admin', isOperator: false })
  plainId = me.id
})

afterAll(async () => {
  await server?.stop()
})

describe('the operator flag over HTTP', () => {
  it('a plain admin gets 403 granting it, to themselves or to anyone, by patch or by invite', async () => {
    expect((await plain.patch(`/users/${plainId}`, { isOperator: true })).status).toBe(403)
    expect((await plain.post('/users', { email: 'sneaky@example.org', name: 'Sneaky', role: 'editor', isOperator: true })).status).toBe(403)
    expect((await plain.post('/users', { email: 'sneaky@example.org', name: 'Sneaky', role: 'none', isOperator: true })).status).toBe(403)
    expect((await plain.get('/auth/me')).body.user.isOperator).toBe(false)
    expect((await plain.get('/system')).status).toBe(403)
  })

  it('an operator can grant and clear it; the grant is audited and the operator then has full access', async () => {
    expect((await operator.patch(`/users/${plainId}`, { isOperator: true })).status).toBe(200)
    expect((await plain.get('/system')).status).toBe(200)
    const audit = (await operator.get('/audit?pageSize=100')).body
    expect(JSON.stringify(audit)).toContain('user.operator_granted')
    expect((await operator.patch(`/users/${plainId}`, { isOperator: false })).status).toBe(200)
    expect((await plain.get('/system')).status).toBe(403)
  })
})
