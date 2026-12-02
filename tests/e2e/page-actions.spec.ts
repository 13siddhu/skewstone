// Take offline, Delete (to the bin) and Restore from the builder screens (Spencer, 2 Dec 2026).
import { expect, test, type Page } from 'playwright/test'

const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@example.org'
const password = process.env.SEED_ADMIN_PASSWORD ?? 'sb-demo-pass-17'

async function signIn(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible({ timeout: 20_000 })
}

async function api(page: Page, method: string, path: string, data?: unknown) {
  const origin = new URL(page.url()).origin
  const res = await page.request.fetch(`/api/v1${path}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, data })
  const text = await res.text()
  expect(res.ok(), `${method} ${path} ${res.status()}: ${text}`).toBeTruthy()
  return text ? (JSON.parse(text) as Record<string, any>) : {}
}

test('take a live page offline, delete it to the bin, and restore it', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page)
  const stamp = `${Date.now().toString(36)}${test.info().parallelIndex}`
  const title = `Bin me ${stamp}`
  const slug = `bin-me-${stamp}`
  const created = await api(page, 'POST', '/pages', { title, template: 'standard', slug })
  const id = String(created.page.id)
  await api(page, 'POST', `/pages/${id}/ops`, { baseRevision: created.revision, ops: [{ op: 'add_block', block: { type: 'Quote', props: { text: 'Hello', attribution: 'A volunteer' } } }] })
  const published = await api(page, 'POST', `/pages/${id}/publish`, { address: `/${slug}` })
  await expect.poll(async () => String((await api(page, 'GET', `/jobs/${published.jobId}`)).state), { timeout: 60_000 }).toBe('done')

  await page.goto(`/pages/${id}`)
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 20_000 })
  // Live: Take offline is offered, Delete is not yet allowed.
  await expect(page.getByTestId('page-delete')).toBeDisabled()
  await page.getByTestId('page-take-offline').click()
  await expect(page.getByRole('dialog')).toContainText('Take this page offline')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('page-take-offline')).toBeVisible()
  await page.getByTestId('page-take-offline').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Take offline' }).click()
  await expect(page.getByTestId('page-take-offline')).toHaveCount(0, { timeout: 60_000 })
  await expect(page.getByTestId('page-delete')).toBeEnabled()

  // Delete asks first, then the page is in the bin and gone from the list.
  await page.getByTestId('page-delete').click()
  await expect(page.getByRole('dialog')).toContainText('Delete this page')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await page.getByTestId('page-delete').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page).toHaveURL(/\/pages$/, { timeout: 20_000 })
  await expect(page.getByRole('link', { name: new RegExp(title) })).toHaveCount(0)

  await page.getByRole('link', { name: 'Bin', exact: true }).click()
  await expect(page).toHaveURL(/\/pages\/bin$/)
  await expect(page.getByRole('heading', { name: 'Bin' })).toBeVisible()
  const row = page.getByTestId('bin-row').filter({ hasText: title })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Restore' }).click()
  await expect(page.getByTestId('bin-row').filter({ hasText: title })).toHaveCount(0, { timeout: 20_000 })

  // Back in the list as a draft, and not live.
  await page.goto('/pages')
  await expect(page.getByRole('link', { name: new RegExp(title) })).toBeVisible({ timeout: 20_000 })
  const back = await api(page, 'GET', `/pages/${id}`)
  expect(back.page.publishedVersionId).toBeNull()
  expect(back.page.deletedAt ?? null).toBeNull()
})
