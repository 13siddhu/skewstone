// No-nanny (7 Dec 2026): a stopped publish offers "Publish anyway", and the checks are the owner's settings.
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

test('a publish stopped by a check can be published anyway with a reason', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page)
  const stamp = `${Date.now().toString(36)}${test.info().parallelIndex}`
  const created = await api(page, 'POST', '/pages', { title: `Anyway ${stamp}`, template: 'standard', slug: `anyway-${stamp}` })
  const id = String(created.page.id)
  await api(page, 'POST', `/pages/${id}/ops`, { baseRevision: created.revision, ops: [{ op: 'add_block', block: { type: 'Quote', props: { text: 'Lorem ipsum dolor', attribution: 'A volunteer' } } }] })

  await page.goto(`/pages/${id}`)
  await page.getByTestId('publish-page').click()
  const anyway = page.getByTestId('publish-anyway')
  await expect(anyway).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/placeholder text/i).first()).toBeVisible()
  await anyway.getByRole('textbox').fill('Testing the publish-anyway path')
  const published = page.waitForResponse((r) => r.url().endsWith(`/api/v1/pages/${id}/publish`) && r.request().method() === 'POST')
  await anyway.getByRole('button', { name: 'Publish anyway' }).click()
  const res = await published
  expect(res.status()).toBeLessThan(300)
  expect(JSON.parse(res.request().postData() ?? '{}').overrideReason).toBe('Testing the publish-anyway path')
  const { jobId } = (await res.json()) as { jobId?: string }
  if (jobId) await expect.poll(async () => String((await api(page, 'GET', `/jobs/${jobId}`)).state), { timeout: 60_000 }).toBe('done')
})

test('Settings › Checks and code saves the owner’s levels', async ({ page }) => {
  await signIn(page)
  await page.goto('/settings/choices')
  await expect(page.getByRole('heading', { name: 'Checks and code' })).toBeVisible({ timeout: 20_000 })
  const before = (await api(page, 'GET', '/settings')).settings.choices ?? {}
  await page.locator('#check-pageTypeRules').selectOption('warn')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/saved/i).first()).toBeVisible({ timeout: 10_000 })
  const after = (await api(page, 'GET', '/settings')).settings.choices
  expect(after.checks.pageTypeRules).toBe('warn')
  await api(page, 'PATCH', '/settings', { choices: { checks: before.checks ?? {} } })
})
