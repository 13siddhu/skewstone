// Stripe donation section: links only. Adds the block through the API, publishes, and checks the live HTML.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from 'playwright/test'

const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@example.org'
const password = process.env.SEED_ADMIN_PASSWORD ?? 'sb-demo-pass-17'
const BUY = 'https://buy.stripe.com/test_00000000000000'
const BUY_MONTHLY = 'https://buy.stripe.com/test_00000000000002'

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

function publishedHtml(slug: string): string | null {
  const roots = [process.env.SITEBUILDER_SITE_ROOT, join(process.cwd(), '.data', 'e2e', 'site'), join(process.cwd(), '.data', 'site')].filter((p): p is string => !!p)
  for (const root of roots) {
    const file = join(root, 'current', slug, 'index.html')
    if (existsSync(file)) return readFileSync(file, 'utf8')
  }
  return null
}

test('a published Stripe donation section links to the placeholder Payment Links', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page)
  const stamp = `${Date.now().toString(36)}${test.info().parallelIndex}`
  const slug = `stripe-give-${stamp}`
  const created = await api(page, 'POST', '/pages', { title: `Stripe give ${stamp}`, template: 'standard', slug })
  const id = String(created.page.id)
  await api(page, 'POST', `/pages/${id}/ops`, {
    baseRevision: created.revision,
    ops: [{
      op: 'add_block',
      block: {
        type: 'StripeDonation',
        props: {
          heading: 'Give today',
          intro: 'Each amount opens a Stripe checkout.',
          currency: '$',
          tiers: [{ amount: '25', impact: 'Feeds one animal in care for a day.', href: BUY }],
          monthly: [{ amount: '10', impact: 'Feeds one animal each month.', href: BUY_MONTHLY }],
          smallPrint: 'Payments are handled by Stripe.',
        },
      },
    }],
  })
  const published = await api(page, 'POST', `/pages/${id}/publish`, {})
  await expect.poll(async () => String((await api(page, 'GET', `/jobs/${published.jobId}`)).state), { timeout: 60_000 }).toBe('done')
  await expect.poll(() => publishedHtml(slug) ?? '', { timeout: 20_000 }).toContain(`href="${BUY}"`)
  const html = publishedHtml(slug) ?? ''
  expect(html).toContain(`href="${BUY_MONTHLY}"`)
  expect(html).toContain('class="tier-give"')
  expect(html).toContain('Payments are handled by Stripe.')
  expect(html).not.toContain('js.stripe.com')
  expect(html).not.toContain('src="/embed.js"')
})
