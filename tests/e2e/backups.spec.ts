import { expect, test } from 'playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@example.org'
const password = process.env.SEED_ADMIN_PASSWORD ?? 'sb-demo-pass-17'

test('Settings › Backups: set the folder, back up, see ok; the key is shown once', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible({ timeout: 20_000 })

  await page.goto('/settings/backups')
  await expect(page.getByRole('heading', { name: 'Backups', level: 1 })).toBeVisible()
  const dir = process.env.E2E_BACKUP_DIR ?? join(mkdtempSync(join(tmpdir(), 'sb-e2e-backups-')), 'b')
  await page.getByLabel('Backup folder on the server').fill(dir)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Backup settings saved.')).toBeVisible()

  await page.getByTestId('backup-now').click()
  await expect(page.getByText('A backup has been queued.')).toBeVisible()
  await expect(async () => {
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByTestId('backup-runs').locator('li').first()).toContainText('ok')
    await expect(page.getByTestId('backup-runs').locator('li').first()).toContainText(dir)
  }).toPass({ timeout: 30_000 })

  if (await page.getByTestId('backup-generate-key').isVisible()) {
    await page.getByTestId('backup-generate-key').click()
    await expect(page.getByRole('dialog')).toContainText('only time the key is shown')
    await expect(page.getByTestId('backup-key')).toHaveText(/^[A-Za-z0-9+/]{43}=$/)
    await page.getByRole('button', { name: 'I have stored it' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('p', { hasText: /^\s*Key [0-9a-f]{16}/ })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Replace key…' }).click()
  await expect(page.getByRole('dialog')).toContainText('still need the current key')
  await page.getByRole('button', { name: 'Close' }).click()
})
