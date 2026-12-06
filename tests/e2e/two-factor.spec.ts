// Two-factor sign-in for a new person. Other specs sign in as the seeded admin, so this one does not turn it on for them.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from 'playwright/test'
import { totpCode } from '../../server/services/totp'

const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@example.org'
const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'sb-demo-pass-17'
const password = 'a-long-e2e-password'

async function signIn(page: Page, email: string, secret: string) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(secret)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

function inviteToken(to: string): string {
  const dir = process.env.SITEBUILDER_MAIL_OUTBOX ?? '.data/e2e/outbox'
  if (!existsSync(dir)) return ''
  const mails = readdirSync(dir)
    .sort()
    .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as { to: string; text: string })
    .filter((mail) => mail.to === to)
  const last = mails[mails.length - 1]
  return last ? (/#token=([A-Za-z0-9_-]+)/.exec(last.text)?.[1] ?? '') : ''
}

async function stableNow(): Promise<Date> {
  const into = Math.floor(Date.now() / 1000) % 30
  if (into >= 28) await new Promise((resolve) => setTimeout(resolve, (30 - into + 1) * 1000))
  return new Date()
}

test('a new user turns on two-factor sign-in and signs in with a code', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, adminEmail, adminPassword)
  await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible({ timeout: 20_000 })

  const email = `totp-${Date.now()}@example.org`
  const origin = new URL(page.url()).origin
  const invited = await page.request.fetch('/api/v1/users', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    data: { email, name: 'Totp Person', role: 'editor' },
  })
  expect(invited.ok(), await invited.text()).toBeTruthy()

  let token = ''
  for (let i = 0; i < 50 && !token; i++) {
    await page.waitForTimeout(200)
    token = inviteToken(email)
  }
  expect(token).not.toBe('')
  const accepted = await page.request.fetch('/api/v1/auth/invite/accept', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    data: { token, name: 'Totp Person', password },
  })
  expect(accepted.ok(), await accepted.text()).toBeTruthy()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await signIn(page, email, password)
  await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible({ timeout: 20_000 })

  await page.goto('/account')
  await expect(page.getByRole('heading', { name: 'Two-factor sign-in' })).toBeVisible()
  await page.getByTestId('totp-start').click()
  const secret = (await page.getByTestId('totp-secret').innerText()).trim()
  expect(await page.getByTestId('totp-uri').innerText()).toContain('otpauth://totp/')
  await page.getByLabel('Code from your app').fill(totpCode(secret, await stableNow()))
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByTestId('totp-recovery')).toBeVisible()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await signIn(page, email, password)
  await expect(page.getByTestId('login-otp')).toBeVisible()
  const at = await stableNow()
  await page.getByTestId('login-otp').fill(totpCode(secret, new Date(at.getTime() + 30_000)))
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible({ timeout: 20_000 })
})
