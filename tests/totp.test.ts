import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptSecret } from '../server/services/auth'
import { AppError } from '../server/services/errors'
import { setup } from './helpers'
import { acceptTotpCode, confirmTotp, startTotp, twoFactorChallenge } from '../server/services/two-factor'
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  hashRecovery,
  hotp,
  readChallenge,
  recoveryMatches,
  signChallenge,
  totpAt,
  totpCode,
  verifyTotp,
  CHALLENGE_TTL_MS,
} from '../server/services/totp'

const KEY = Buffer.alloc(32, 7)
const SECRET_B32 = base32Encode(KEY)

/** RFC 6238 appendix B, SHA-1, truncated to 6 digits. */
const RFC_SHA1 = Buffer.from('12345678901234567890', 'ascii')
const RFC_VECTORS: [number, string][] = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
]

describe('TOTP', () => {
  it('matches the RFC 6238 SHA-1 vectors at 6 digits', () => {
    for (const [unix, code] of RFC_VECTORS) expect(totpAt(RFC_SHA1, unix)).toBe(code)
    expect(hotp(RFC_SHA1, 1)).toBe('287082')
  })

  it('accepts one step either side and refuses two', () => {
    const t = new Date('2026-06-01T12:00:00Z')
    const step = Math.floor(t.getTime() / 1000 / 30)
    expect(verifyTotp(SECRET_B32, totpCode(SECRET_B32, t), t, null)).toBe(step)
    expect(verifyTotp(SECRET_B32, totpCode(SECRET_B32, new Date(t.getTime() - 30_000)), t, null)).toBe(step - 1)
    expect(verifyTotp(SECRET_B32, totpCode(SECRET_B32, new Date(t.getTime() + 30_000)), t, null)).toBe(step + 1)
    expect(verifyTotp(SECRET_B32, totpCode(SECRET_B32, new Date(t.getTime() - 60_000)), t, null)).toBeNull()
    expect(verifyTotp(SECRET_B32, totpCode(SECRET_B32, new Date(t.getTime() + 60_000)), t, null)).toBeNull()
  })

  it('refuses a code from a step already used, and accepts the next step', () => {
    const t = new Date('2026-06-01T12:00:00Z')
    const code = totpCode(SECRET_B32, t)
    const step = verifyTotp(SECRET_B32, code, t, null)
    expect(step).not.toBeNull()
    expect(verifyTotp(SECRET_B32, code, t, step)).toBeNull()
    const nextAt = new Date(t.getTime() + 30_000)
    const next = totpCode(SECRET_B32, nextAt)
    expect(verifyTotp(SECRET_B32, next, nextAt, step)).toBe(step! + 1)
    expect(verifyTotp(SECRET_B32, next, nextAt, step! + 1)).toBeNull()
  })

  it('signs a challenge for 5 minutes and rejects a tampered signature', () => {
    const now = new Date('2026-06-01T12:00:00Z')
    const token = signChallenge({ id: 'user_1', exp: now.getTime() + CHALLENGE_TTL_MS, store: 'user' }, KEY)
    expect(readChallenge(token, KEY, new Date(now.getTime() + CHALLENGE_TTL_MS - 1))).toMatchObject({ id: 'user_1', store: 'user' })
    expect(readChallenge(token, KEY, new Date(now.getTime() + CHALLENGE_TTL_MS))).toBeNull()
    const dot = token.indexOf('.')
    const flipped = token.slice(dot + 1, -1) + (token.endsWith('A') ? 'B' : 'A')
    expect(readChallenge(`${token.slice(0, dot + 1)}${flipped}`, KEY, now)).toBeNull()
    expect(readChallenge(token, Buffer.alloc(32, 8), now)).toBeNull()
  })

  it('does not leave the secret in the ciphertext', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'))
    const stored = encryptSecret(KEY, JSON.stringify({ secret, recovery: ['abc'] }))
    expect(stored.includes(secret)).toBe(false)
    expect(Buffer.from(stored, 'base64').includes(Buffer.from(secret))).toBe(false)
    expect(base32Decode(secret).equals(Buffer.from('12345678901234567890', 'ascii'))).toBe(true)
  })
})

describe('recovery codes', () => {
  const envKey = Buffer.alloc(32, 9).toString('base64')

  beforeEach(() => vi.stubEnv('SITEBUILDER_SECRET_KEY', envKey))
  afterEach(() => vi.unstubAllEnvs())

  it('makes 8 codes, and each works a single time', () => {
    const codes = generateRecoveryCodes()
    expect(codes).toHaveLength(8)
    expect(new Set(codes).size).toBe(8)
    for (const code of codes) expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
    expect(recoveryMatches(hashRecovery(codes[0]!), codes[0]!.toLowerCase())).toBe(true)
    expect(recoveryMatches(hashRecovery(codes[0]!), codes[1]!)).toBe(false)

    const s = setup()
    const started = startTotp(s.ctx, s.editor.id)
    const { recoveryCodes } = confirmTotp(s.ctx, s.editor.id, totpCode(started.secret, s.clock.now()))
    const raw = s.sqlite.prepare('SELECT totp FROM users WHERE id = ?').get(s.editor.id) as { totp: string }
    expect(raw.totp.includes(started.secret)).toBe(false)
    expect(raw.totp.includes(recoveryCodes[0]!)).toBe(false)

    const first = twoFactorChallenge(s.ctx, s.editor.id)
    expect(acceptTotpCode(s.ctx, first!.challenge, recoveryCodes[0]!).id).toBe(s.editor.id)
    const second = twoFactorChallenge(s.ctx, s.editor.id)
    expect(() => acceptTotpCode(s.ctx, second!.challenge, ` ${recoveryCodes[0]!.toLowerCase()} `)).toThrow(AppError)
  })
})
