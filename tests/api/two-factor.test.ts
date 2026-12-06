import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { totpCode } from '../../server/services/totp'
import { Client } from './client'
import { lastEmail, PASSWORD, startServer, tokenFrom, type TestServer } from './server'

async function atAStableStep(): Promise<Date> {
  const into = Math.floor(Date.now() / 1000) % 30
  if (into >= 28) await new Promise((resolve) => setTimeout(resolve, (30 - into + 1) * 1000))
  return new Date()
}

describe('two-factor over HTTP', () => {
  let server: TestServer
  beforeAll(async () => {
    server = await startServer()
  })
  afterAll(async () => {
    await server?.stop()
  })

  async function invite(admin: Client, email: string, name: string) {
    const created = await admin.post('/users', { email, name, role: 'editor' })
    expect(created.status).toBe(200)
    let token = ''
    for (let i = 0; i < 100 && !token; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      try {
        token = tokenFrom(lastEmail(server.outbox, email).text)
      } catch {}
    }
    expect(token).not.toBe('')
    const accepted = await new Client(server.baseUrl).post('/auth/invite/accept', { token, name, password: PASSWORD })
    expect(accepted.status).toBe(200)
  }

  it('asks for a code, accepts it once, accepts a recovery code once, and an admin can reset it', async () => {
    const email = `totp-${Date.now()}@example.org`
    const admin = new Client(server.baseUrl)
    await admin.login('admin@example.org', PASSWORD)
    await invite(admin, email, 'Totp Person')

    const person = new Client(server.baseUrl)
    await person.login(email, PASSWORD)
    expect((await person.get('/auth/totp')).body).toEqual({ enabled: false })
    const start = await person.post('/auth/totp/start')
    expect(start.status).toBe(200)
    expect(start.body.uri).toContain('otpauth://totp/')
    const secret = start.body.secret as string
    expect(secret).toMatch(/^[A-Z2-7]+$/)
    const confirmed = await person.post('/auth/totp/confirm', { code: totpCode(secret, await atAStableStep()) })
    expect(confirmed.status).toBe(200)
    const recovery = confirmed.body.recoveryCodes as string[]
    expect(recovery).toHaveLength(8)
    await person.post('/auth/logout')

    const anon = new Client(server.baseUrl)
    const pending = await anon.post('/auth/login', { email, password: PASSWORD })
    expect(pending.status).toBe(200)
    expect(pending.body).toMatchObject({ twoFactorRequired: true })
    expect(pending.body.user).toBeUndefined()
    expect(JSON.stringify(pending.body)).not.toContain(secret)
    expect((await anon.get('/auth/me')).status).toBe(401)

    const wrong = await anon.post('/auth/login/totp', { challenge: pending.body.challenge, code: '000000' })
    expect(wrong.status).toBe(401)
    const at = await atAStableStep()
    const code = totpCode(secret, new Date(at.getTime() + 30_000))
    const signed = await anon.post('/auth/login/totp', { challenge: pending.body.challenge, code })
    expect(signed.status).toBe(200)
    expect(signed.body.user.email).toBe(email)
    expect((await anon.get('/auth/me')).status).toBe(200)
    await anon.post('/auth/logout')

    const again = await new Client(server.baseUrl).post('/auth/login', { email, password: PASSWORD })
    const reused = await new Client(server.baseUrl).post('/auth/login/totp', { challenge: again.body.challenge, code })
    expect(reused.status).toBe(401)

    const withRecovery = new Client(server.baseUrl)
    const recoveryLogin = await withRecovery.post('/auth/login', { email, password: PASSWORD })
    const used = await withRecovery.post('/auth/login/totp', { challenge: recoveryLogin.body.challenge, code: recovery[0] })
    expect(used.status).toBe(200)
    const once = await new Client(server.baseUrl).post('/auth/login', { email, password: PASSWORD })
    expect((await new Client(server.baseUrl).post('/auth/login/totp', { challenge: once.body.challenge, code: recovery[0] })).status).toBe(401)

    const listed = await admin.get('/users')
    const row = listed.body.items.find((item: { email: string }) => item.email === email)
    expect(row.totpEnabled).toBe(true)
    expect(JSON.stringify(row)).not.toContain(secret)
    const me = await admin.get('/auth/me')
    const self = await admin.post(`/users/${me.body.user.id}/totp/reset`)
    expect(self.status).toBe(409)
    expect(self.body.error.code).toBe('invalid_state')
    expect((await admin.post(`/users/${row.id}/totp/reset`)).status).toBe(200)
    const after = new Client(server.baseUrl)
    const signedIn = await after.login(email, PASSWORD)
    expect(signedIn.body.twoFactorRequired).toBeUndefined()
    expect(signedIn.body.user.email).toBe(email)
    expect((await after.get('/auth/me')).status).toBe(200)
  })

  it('rate-limits the 11th bad code for one person', async () => {
    const email = `totp-limit-${Date.now()}@example.org`
    const admin = new Client(server.baseUrl)
    await admin.login('admin@example.org', PASSWORD)
    await invite(admin, email, 'Limit Person')
    const person = new Client(server.baseUrl)
    await person.login(email, PASSWORD)
    const start = await person.post('/auth/totp/start')
    await person.post('/auth/totp/confirm', { code: totpCode(start.body.secret, await atAStableStep()) })
    const anon = new Client(server.baseUrl)
    const pending = await anon.post('/auth/login', { email, password: PASSWORD })
    expect(pending.body.twoFactorRequired).toBe(true)
    for (let i = 0; i < 10; i++) {
      const bad = await anon.post('/auth/login/totp', { challenge: pending.body.challenge, code: '000000' })
      expect(bad.status).toBe(401)
    }
    const limited = await anon.post('/auth/login/totp', { challenge: pending.body.challenge, code: '000000' })
    expect(limited.status).toBe(429)
    expect(limited.body.error.code).toBe('rate_limited')
  })
})
