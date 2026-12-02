// The landing-page gate in a real server (Spencer, 2 Dec 2026 08:48 BKK). A token builds through the agent REST door
// (/agent/v1, the same operations as MCP): a new plugin, its settings and CSS, a new page type, and a unique page that
// goes live only at its public address. Then a person changes the plugin CSS on Settings, Plugins, and the live page
// follows. The seeded e2e site has one admin, so the token here is the admin's; the editor- and publisher-owned
// tokens are covered in tests/usecase-landing-page-gate.test.ts.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from 'playwright/test'

const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@example.org'
const password = process.env.SEED_ADMIN_PASSWORD ?? 'sb-demo-pass-17'
const HERO = 'campaign-kit/CampaignHero'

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
  expect(res.ok(), `${method} ${path} ${res.status()}`).toBeTruthy()
  return text ? (JSON.parse(text) as Record<string, any>) : {}
}

function agentApi(page: Page, secret: string) {
  return async (method: string, path: string, data?: unknown, ok = true) => {
    const res = await page.request.fetch(`/agent/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, data })
    const body = (await res.json().catch(() => ({}))) as Record<string, any>
    if (ok) expect(res.ok(), `${method} ${path} ${res.status()} ${body?.error?.code ?? ''}`).toBeTruthy()
    return { status: res.status(), body }
  }
}

function liveHtml(slug: string): string | null {
  const root = process.env.SITEBUILDER_SITE_ROOT
  if (!root) return null
  const file = join(root, 'current', slug, 'index.html')
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

test('a token builds a plugin, a page type and a unique page; a person restyles the plugin on Settings, Plugins', async ({ page }) => {
  test.skip(!process.env.SITEBUILDER_SITE_ROOT, 'needs the server site root to read the live page')
  test.setTimeout(180_000)
  await signIn(page)
  const stamp = `${Date.now().toString(36)}${test.info().parallelIndex}`
  const made = await api(page, 'POST', '/agent/tokens', { name: `Gate ${stamp}`, access: 'draft' })
  const agent = agentApi(page, String(made.secret))
  const form = await api(page, 'POST', '/embeds', { provider: 'virtuous', name: `Gate form ${stamp}`, config: { formId: `gate${stamp}` } })

  const files = {
    'plugin.json': JSON.stringify({
      id: 'campaign-kit',
      name: 'Campaign kit',
      version: '1.0.0',
      sitebuilder: '>=0.1.0 <0.2.0',
      permissions: ['blocks', 'settings'],
      csp: { img: [], frame: [], script: [], connect: [], font: [] },
      settings: { type: 'object', fields: { kicker: { type: 'string', max: 40, default: 'Appeal' } } },
      blocks: [{ type: 'CampaignHero', v: 1, label: 'Campaign hero', category: 'Calls to action', props: { type: 'object', fields: { heading: { type: 'string', max: 80, required: true }, lede: { type: 'string', max: 200, required: true } } }, template: 'hero.html', css: 'hero.css', example: { heading: 'Keep them warm', lede: 'One gift buys a blanket.' } }],
    }),
    'hero.html': '<section class="campaign-hero"><p class="kicker">{{kicker}}</p><h2>{{heading}}</h2><p class="lede">{{lede}}</p></section>',
    'hero.css': '.campaign-hero { padding: 3rem 1rem; }',
  }
  const listed = (await agent('GET', '/plugins/list')).body
  if (!listed.plugins.some((p: any) => p.plugin_id === 'campaign-kit')) {
    const installed = (await agent('POST', '/plugins', { files, reason: 'Gate test' })).body
    expect(installed.status).toBe('enabled')
  }
  await agent('POST', '/plugins/settings', { plugin_id: 'campaign-kit', settings: { kicker: `Winter ${stamp}` }, reason: 'Gate test' })
  await agent('POST', '/plugins/css', { plugin_id: 'campaign-kit', css: '.campaign-hero .kicker { letter-spacing: 0.2em; }', reason: 'Gate test' })
  await agent('POST', '/edits/save-page-type', {
    key: 'campaign-landing',
    rules: { label: 'Campaign landing', allowedBlocks: [HERO, 'RichText', 'Quote', 'DonationEmbed'], requiredBlocks: [HERO, 'DonationEmbed'], startingBlocks: [] },
    reason: 'Gate test',
  })

  const guid = randomUUID()
  const created = (await agent('POST', '/edits/create-page', {
    title: `Winter warmth ${stamp}`,
    page_type: 'campaign-landing',
    slug: guid,
    sections: [
      { type: HERO, props: { heading: `Nobody sleeps cold ${stamp}`, lede: 'Forty pounds buys a sleeping bag.' } },
      { type: 'Quote', props: { text: 'The blanket was the first warm thing I had held in weeks.', attribution: 'Dan' } },
      { type: 'DonationEmbed', props: { heading: 'Give now', embed: form.id, anchor: 'donate' } },
    ],
    reason: 'Gate test',
  })).body
  const changeId = String(created.change.id)
  const onGuid = await agent('POST', `/changes/${changeId}/publish`, { confirm_url: `/${guid}` }, false)
  expect(onGuid.status).toBe(400)
  expect(onGuid.body.error?.code).toBe('validation_failed')
  const slug = `winter-warmth-${stamp}`
  await agent('POST', '/edits/page-details', { page_id: created.result.page_id, slug, change_id: changeId, reason: 'Gate test' })
  await agent('POST', `/changes/${changeId}/publish`, { confirm_url: `/${slug}` })
  await expect.poll(() => liveHtml(slug)?.includes(`data-sb-plugin="${HERO}"`) ?? false, { timeout: 60_000 }).toBe(true)
  const html = liveHtml(slug)!
  expect(html).toContain(`Winter ${stamp}`)
  expect(html).toMatch(/letter-spacing:\s*0?\.2em/)
  expect(html).toContain(`data-vform="gate${stamp}"`)

  // A person changes the plugin CSS on Settings, Plugins: the same service the token used.
  await page.goto('/settings/plugins')
  const card = page.getByTestId('plugin-card-campaign-kit')
  await expect(card).toBeVisible({ timeout: 20_000 })
  await expect(card.getByTestId('plugin-css')).toHaveValue('.campaign-hero .kicker { letter-spacing: 0.2em; }')
  await card.getByTestId('plugin-css').fill('.campaign-hero h2 { text-transform: uppercase; }')
  await card.getByTestId('plugin-css-save').click()
  await expect(page.getByText('Plugin CSS saved.')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => liveHtml(slug)?.includes('text-transform:uppercase') || liveHtml(slug)?.includes('text-transform: uppercase') || false, { timeout: 60_000 }).toBe(true)
})
