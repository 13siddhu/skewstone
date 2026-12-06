import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '../server/services/errors'
import { syncInstallFromSite } from '../server/services/multisite/phase1'
import { setMultisite } from '../server/services/multisite/state'
import type { SitePool } from '../server/services/site-pool'
import { findPerson } from '../server/services/sign-in'
import { totpCode } from '../server/services/totp'
import {
  acceptTotpCode,
  confirmTotp,
  disableTotp,
  resetTotp,
  resetTwoFactorByEmail,
  startTotp,
  twoFactorChallenge,
} from '../server/services/two-factor'
import { setup } from './helpers'

const KEY = Buffer.alloc(32, 4).toString('base64')

function enable(s: ReturnType<typeof setup>, userId: string) {
  const started = startTotp(s.ctx, userId)
  const confirmed = confirmTotp(s.ctx, userId, totpCode(started.secret, s.clock.now()))
  return { secret: started.secret, recoveryCodes: confirmed.recoveryCodes }
}

function identityTotp(s: ReturnType<typeof setup>, userId: string): string | null {
  return (s.install.prepare('SELECT totp FROM identities WHERE id = ?').get(userId) as { totp: string | null }).totp
}

function userTotp(s: ReturnType<typeof setup>, userId: string): string | null {
  return (s.sqlite.prepare('SELECT totp FROM users WHERE id = ?').get(userId) as { totp: string | null }).totp
}

describe('two-factor sign-in', () => {
  beforeEach(() => vi.stubEnv('SITEBUILDER_SECRET_KEY', KEY))
  afterEach(() => {
    setMultisite(null)
    vi.unstubAllEnvs()
  })

  it('challenges from the site user when the identity row has been cleared', () => {
    const s = setup()
    const { secret } = enable(s, s.editor.id)
    expect(identityTotp(s, s.editor.id)).toBeTruthy()
    s.install.prepare('UPDATE identities SET totp = NULL WHERE id = ?').run(s.editor.id)
    const before = s.sqlite.prepare('SELECT last_login_at FROM users WHERE id = ?').get(s.editor.id) as { last_login_at: string | null }
    expect(findPerson(s.ctx, 'asha@example.org', 'a-long-test-password')?.id).toBe(s.editor.id)
    const after = s.sqlite.prepare('SELECT last_login_at FROM users WHERE id = ?').get(s.editor.id) as { last_login_at: string | null }
    expect(after.last_login_at).toBe(before.last_login_at)
    expect(identityTotp(s, s.editor.id)).toBeNull()
    const challenge = twoFactorChallenge(s.ctx, s.editor.id)
    expect(challenge?.twoFactorRequired).toBe(true)
    const next = totpCode(secret, new Date(s.clock.now().getTime() + 30_000))
    expect(acceptTotpCode(s.ctx, challenge!.challenge, next).email).toBe('asha@example.org')
    expect(userTotp(s, s.editor.id)).toBeTruthy()
  })

  it('challenges from the identity when multisite is on and the site user row is clear', () => {
    const s = setup()
    const { secret } = enable(s, s.editor.id)
    s.sqlite.prepare('UPDATE users SET totp = NULL WHERE id = ?').run(s.editor.id)
    setMultisite({
      install: s.install,
      pool: { closeAll() {} } as SitePool,
      dataRoot: '.data',
      legacySiteId: s.ctx.siteId,
      rootDomain: null,
    })
    const before = s.install.prepare('SELECT last_login_at FROM identities WHERE id = ?').get(s.editor.id) as { last_login_at: string | null }
    expect(findPerson(s.ctx, 'ASHA@example.org', 'a-long-test-password')?.id).toBe(s.editor.id)
    const after = s.install.prepare('SELECT last_login_at FROM identities WHERE id = ?').get(s.editor.id) as { last_login_at: string | null }
    expect(after.last_login_at).toBe(before.last_login_at)
    expect(userTotp(s, s.editor.id)).toBeNull()
    const challenge = twoFactorChallenge(s.ctx, s.editor.id)
    expect(challenge?.twoFactorRequired).toBe(true)
    expect(acceptTotpCode(s.ctx, challenge!.challenge, totpCode(secret, new Date(s.clock.now().getTime() + 30_000))).id).toBe(s.editor.id)
  })

  it('does not ask for a code in the public demo, and refuses enrolment', () => {
    const s = setup()
    enable(s, s.editor.id)
    vi.stubEnv('SITEBUILDER_DEMO_MODE', '1')
    expect(twoFactorChallenge(s.ctx, s.editor.id)).toBeNull()
    expect(() => startTotp(s.ctx, s.admin.id)).toThrow(/demo cannot turn on/)
    expect(() => disableTotp(s.ctx, s.editor.id, { password: 'a-long-test-password' })).toThrow(/demo cannot change/)
    expect(userTotp(s, s.editor.id)).toBeTruthy()
  })

  it('leaves identities.totp alone when the site file is mirrored', () => {
    const s = setup()
    enable(s, s.editor.id)
    const kept = identityTotp(s, s.editor.id)
    expect(kept).toBeTruthy()
    s.sqlite.prepare('UPDATE users SET totp = NULL').run()
    syncInstallFromSite(s.sqlite, s.install, { now: s.clock.now })
    expect(identityTotp(s, s.editor.id)).toBe(kept)
  })

  it('turns off only with the current password or a code', () => {
    const s = setup()
    const { secret } = enable(s, s.editor.id)
    expect(() => disableTotp(s.ctx, s.editor.id, {})).toThrow(/password or code/)
    expect(() => disableTotp(s.ctx, s.editor.id, { password: 'not-the-password' })).toThrow(/password or code/)
    expect(userTotp(s, s.editor.id)).toBeTruthy()
    disableTotp(s.ctx, s.editor.id, { password: 'a-long-test-password' })
    expect(twoFactorChallenge(s.ctx, s.editor.id)).toBeNull()
    expect(identityTotp(s, s.editor.id)).toBeNull()

    const again = enable(s, s.editor.id)
    expect(again.secret).not.toBe(secret)
    disableTotp(s.ctx, s.editor.id, { code: totpCode(again.secret, new Date(s.clock.now().getTime() + 30_000)) })
    expect(userTotp(s, s.editor.id)).toBeNull()
  })

  it('audits a wrong code and does not store the code', () => {
    const s = setup()
    enable(s, s.editor.id)
    const challenge = twoFactorChallenge(s.ctx, s.editor.id)!
    expect(() => acceptTotpCode(s.ctx, challenge.challenge, '000000')).toThrow(/not right/)
    const rows = s.sqlite.prepare("SELECT action, details FROM audit_events WHERE action = 'auth.totp_failed'").all() as { action: string; details: string | null }[]
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows[0])).not.toContain('000000')
  })

  it('refuses a self reset and the CLI clears both stores', () => {
    const s = setup()
    enable(s, s.admin.id)
    expect(() => resetTotp(s.ctx, s.admin, s.admin.id)).toThrow(/your account/)
    expect(userTotp(s, s.admin.id)).toBeTruthy()
    expect(resetTwoFactorByEmail(s.ctx, 'Spencer@example.org')).toBe(true)
    expect(userTotp(s, s.admin.id)).toBeNull()
    expect(identityTotp(s, s.admin.id)).toBeNull()
    expect(resetTwoFactorByEmail(s.ctx, 'nobody@example.org')).toBe(false)
    const details = s.sqlite.prepare("SELECT details FROM audit_events WHERE action = 'auth.totp_reset'").all() as { details: string }[]
    expect(details.some((row) => row.details.includes('"via":"cli"'))).toBe(true)
  })

  it('fails closed when the ciphertext cannot be read', () => {
    const s = setup()
    s.sqlite.prepare('UPDATE users SET totp = ? WHERE id = ?').run('not-a-secret', s.editor.id)
    expect(() => twoFactorChallenge(s.ctx, s.editor.id)).toThrow(AppError)
    try {
      twoFactorChallenge(s.ctx, s.editor.id)
    } catch (err) {
      expect(err).toMatchObject({ code: 'not_set_up' })
    }
  })
})
