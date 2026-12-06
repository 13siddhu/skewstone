// Forms and embeds: add a Vimeo preset and a generic iframe, and check the live preview.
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

test('an admin adds a Vimeo embed and a generic iframe from the forms screen', async ({ page }) => {
  test.setTimeout(120_000)
  page.on('dialog', (dialog) => dialog.accept())
  await signIn(page)
  const before = (await api(page, 'GET', '/settings')).settings
  const stamp = `${Date.now().toString(36)}${test.info().parallelIndex}`
  const film = `Vimeo ${stamp}`
  const widget = `Widget ${stamp}`

  try {
    await page.goto('/settings/security')
    await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('embed-hosts').fill('example.com')
    await page.getByTestId('embed-providers-save').click()
    await expect(page.getByText('Saved.')).toBeVisible({ timeout: 10_000 })

    await page.goto('/forms')
    await expect(page.getByRole('heading', { name: 'Forms and embeds' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('Not ready yet')).toHaveCount(0)

    await page.getByTestId('embed-name').fill(film)
    await page.getByTestId('embed-provider').selectOption('vimeo')
    await page.getByTestId('embed-input').fill('https://vimeo.com/76979871')
    const vimeo = page.getByTestId('embed-preview')
    await expect(vimeo).toBeVisible()
    await expect(vimeo).toHaveAttribute('src', /player\.vimeo\.com\/video\/76979871/)
    await page.getByTestId('embed-add').click()
    await expect(page.getByTestId('embed-row').filter({ hasText: film })).toBeVisible({ timeout: 10_000 })

    await page.getByTestId('embed-name').fill(widget)
    await page.getByTestId('embed-provider').selectOption('iframe')
    await page.getByTestId('embed-input').fill('https://example.com/signup')
    const frame = page.getByTestId('embed-preview')
    await expect(frame).toHaveAttribute('src', 'https://example.com/signup')
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups')
    await expect(frame).toHaveAttribute('title', widget)
    await page.getByTestId('embed-add').click()
    await expect(page.getByTestId('embed-row').filter({ hasText: widget })).toBeVisible({ timeout: 10_000 })

    await page.getByTestId('embed-row').filter({ hasText: film }).getByTestId('embed-delete').click()
    await expect(page.getByTestId('embed-row').filter({ hasText: film })).toHaveCount(0)
    await page.getByTestId('embed-row').filter({ hasText: widget }).getByTestId('embed-delete').click()
    await expect(page.getByTestId('embed-row').filter({ hasText: widget })).toHaveCount(0)
  } finally {
    const patch: Record<string, unknown> = {
      choices: { embedHosts: before.choices?.embedHosts ?? [], embedAnyHost: before.choices?.embedAnyHost ?? false },
    }
    if (before.allowedEmbedProviders) patch.allowedEmbedProviders = before.allowedEmbedProviders
    await api(page, 'PATCH', '/settings', patch)
  }
})
