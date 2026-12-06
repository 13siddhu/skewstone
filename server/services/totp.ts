// RFC 6238 TOTP (SHA-1, 6 digits, 30 seconds) and the bits around it: base32, recovery codes, the sign-in challenge.
// node:crypto only. The secret itself is encrypted at rest by the caller.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const TOTP_PERIOD = 30
export const TOTP_DIGITS = 6
export const CHALLENGE_TTL_MS = 5 * 60_000

export function base32Encode(data: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of data) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += BASE32[(value >> bits) & 31]
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(input: string): Buffer {
  const clean = input.replace(/=+$/g, '').replace(/\s/g, '').toUpperCase()
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch)
    if (idx < 0) throw new Error('Not base32.')
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out.push((value >> bits) & 255)
    }
  }
  return Buffer.from(out)
}

/** HOTP truncated to `digits`. Counter is the 8-byte big-endian moving factor. */
export function hotp(key: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac('sha1', key).update(buf).digest()
  const offset = hmac[hmac.length - 1]! & 0x0f
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff)
  return (bin % 10 ** digits).toString().padStart(digits, '0')
}

/** TOTP at a unix time. `key` is the raw secret, not base32. */
export function totpAt(key: Buffer, unixSeconds: number, digits = TOTP_DIGITS, period = TOTP_PERIOD): string {
  return hotp(key, Math.floor(unixSeconds / period), digits)
}

/** Current code for a base32 secret. Tests and the sign-in page share this. */
export function totpCode(secret: string, at = new Date()): string {
  return totpAt(base32Decode(secret), Math.floor(at.getTime() / 1000))
}

export function generateSecret(): string {
  return base32Encode(randomBytes(20))
}

export function otpauthUri(email: string, secret: string, issuer = 'Skewstone'): string {
  const label = encodeURIComponent(`${issuer}:${email}`)
  const query = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD) })
  return `otpauth://totp/${label}?${query}`
}

/**
 * The matching 30-second step, or null. Steps at or before `lastStep` are refused (replay).
 * The window is the current step and one either side.
 */
export function verifyTotp(secret: string, code: string, now: Date, lastStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null
  let key: Buffer
  try {
    key = base32Decode(secret)
  } catch {
    return null
  }
  const counter = Math.floor(now.getTime() / 1000 / TOTP_PERIOD)
  let matched: number | null = null
  for (const delta of [-1, 0, 1]) {
    const step = counter + delta
    if (step < 0 || (lastStep != null && step <= lastStep)) continue
    const expected = hotp(key, step)
    if (expected.length === code.length && timingSafeEqual(Buffer.from(expected), Buffer.from(code))) matched = step
  }
  return matched
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = []
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(10)
    let body = ''
    for (let j = 0; j < 10; j++) body += RECOVERY_ALPHABET[bytes[j]! % RECOVERY_ALPHABET.length]
    codes.push(`${body.slice(0, 5)}-${body.slice(5)}`)
  }
  return codes
}

export function normalizeRecovery(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase()
}

export function hashRecovery(code: string): string {
  return createHash('sha256').update(normalizeRecovery(code)).digest('hex')
}

export function recoveryMatches(stored: string, code: string): boolean {
  const hash = hashRecovery(code)
  const a = Buffer.from(stored)
  const b = Buffer.from(hash)
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface ChallengePayload {
  id: string
  exp: number
  store: 'user' | 'identity'
}

export function signChallenge(payload: ChallengePayload, key: Buffer): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = createHmac('sha256', key).update(body).digest().toString('base64url')
  return `${body}.${sig}`
}

export function readChallenge(token: string, key: Buffer, now: Date): ChallengePayload | null {
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const body = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = createHmac('sha256', key).update(body).digest()
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null
  let payload: ChallengePayload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as ChallengePayload
  } catch {
    return null
  }
  if (!payload?.id || (payload.store !== 'user' && payload.store !== 'identity')) return null
  if (payload.exp <= now.getTime()) return null
  return payload
}
