// Backups over HTTP (ADR 0028): rights, settings, the one-time key, and honest ok/failed status. Own server.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from './client'
import { ADMIN_EMAIL, lastEmail, PASSWORD, startServer, tokenFrom, type TestServer } from './server'

let server: TestServer
let admin: Client
let editor: Client
let outside: string

beforeAll(async () => {
  outside = mkdtempSync(join(tmpdir(), 'sb-api-backups-'))
  server = await startServer({ SITEBUILDER_BACKUP_DIR: join(outside, 'env-default') })
  admin = new Client(server.baseUrl)
  await admin.login(ADMIN_EMAIL, PASSWORD)
  expect((await admin.post('/users', { email: 'ed@example.org', name: 'Ed', role: 'editor' })).status).toBe(200)
  let token = ''
  for (let i = 0; i < 100 && !token; i++) {
    await new Promise((res) => setTimeout(res, 100))
    try {
      token = tokenFrom(lastEmail(server.outbox, 'ed@example.org').text)
    } catch {}
  }
  editor = new Client(server.baseUrl)
  expect((await editor.post('/auth/invite/accept', { token, name: 'Ed', password: PASSWORD })).status).toBe(200)
  await editor.login('ed@example.org', PASSWORD)
})

afterAll(async () => {
  await server?.stop()
  rmSync(outside, { recursive: true, force: true })
})

async function lastRun(after: string | null) {
  for (let i = 0; i < 150; i++) {
    const r = (await admin.get('/backups')).body
    const run = r.runs[0]
    if (run && run.id !== after && run.state !== 'running') return { status: r, run }
    await new Promise((res) => setTimeout(res, 200))
  }
  throw new Error('no backup run finished')
}

describe('backups over HTTP', () => {
  it('an editor cannot see or change backups', async () => {
    expect((await editor.get('/backups')).status).toBe(403)
    expect((await editor.post('/backups')).status).toBe(403)
    expect((await editor.put('/backups/settings', { dir: outside })).status).toBe(403)
    expect((await editor.post('/backups/key', {})).status).toBe(403)
  })

  it('the admin sets the folder, backs up, and sees ok with the path', async () => {
    const first = (await admin.get('/backups')).body
    expect(first.settings.effectiveDir).toBe(join(outside, 'env-default'))
    expect((await admin.put('/backups/settings', { dir: 'relative/path' })).status).toBe(400)
    expect((await admin.put('/backups/settings', { dir: join(server.dir, 'inside') })).status).toBe(400)
    const dir = join(outside, 'chosen')
    const saved = await admin.put('/backups/settings', { dir, encrypt: false })
    expect(saved.status).toBe(200)
    expect(saved.body.settings).toMatchObject({ dir, effectiveDir: dir, encrypting: false })
    const before = first.runs[0]?.id ?? null
    expect((await admin.post('/backups')).body.jobId).toBeTruthy()
    const { status, run } = await lastRun(before)
    expect(run).toMatchObject({ state: 'ok', encrypted: false })
    expect(run.path.startsWith(dir)).toBe(true)
    expect(status.banner).toBeNull()
    expect(readdirSync(dir).filter((n) => n.startsWith('backup-')).length).toBeGreaterThan(0)
    expect((await admin.get('/backups?banner=1')).body).toEqual({ banner: null })
    expect((await admin.get('/system')).body.lastBackup).toMatchObject({ state: 'ok' })
  })

  it('the key is shown once, replacing it needs confirmation, and encrypted runs record it', async () => {
    const made = await admin.post('/backups/key', {})
    expect(made.status).toBe(200)
    expect(made.body.key).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    expect((await admin.get('/backups')).body.settings).toMatchObject({ hasKey: true, keyFingerprint: made.body.fingerprint })
    expect(JSON.stringify((await admin.get('/backups')).body)).not.toContain(made.body.key)
    expect((await admin.post('/backups/key', {})).status).toBe(409)
    const replaced = await admin.post('/backups/key', { replace: true })
    expect(replaced.status).toBe(200)
    expect(replaced.body.replaced).toBe(made.body.fingerprint)
    await admin.put('/backups/settings', { encrypt: true })
    const before = (await admin.get('/backups')).body.runs[0]?.id ?? null
    await admin.post('/backups')
    expect((await lastRun(before)).run).toMatchObject({ state: 'ok', encrypted: true })
    await admin.put('/backups/settings', { encrypt: false })
  })

  it('a folder that cannot be written shows failed and a banner, never done', async () => {
    const dir = join(outside, 'going-away')
    expect((await admin.put('/backups/settings', { dir })).status).toBe(200)
    rmSync(dir, { recursive: true, force: true })
    writeFileSync(dir, 'not a folder')
    const before = (await admin.get('/backups')).body.runs[0]?.id ?? null
    await admin.post('/backups')
    const { status, run } = await lastRun(before)
    expect(run.state).toBe('failed')
    expect(run.reason).toMatch(/not a folder|cannot be created/)
    expect(status.banner).toMatchObject({ level: 'danger' })
    expect((await admin.get('/backups?banner=1')).body.banner.level).toBe('danger')
  })
})
