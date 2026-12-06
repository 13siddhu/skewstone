import { expect, test, type Page } from 'playwright/test'
import { renderAnalyticsJs, renderPageHtml, type SiteRenderContext } from '../../server/services/render'
import { emptyPageDoc } from '../../shared/page'
import { richTextFromParagraphs } from '../../shared/richtext'
import type { TrackingSettings } from '../../shared/settings'

// Served from a made-up origin through page.route, so the page keeps its real CSP and nothing reaches Google.
// Like header-extras, this file never opens the app.

const ORIGIN = 'https://charity.test'
const GOOGLE = /googletagmanager\.com|google-analytics\.com/

function site(tracking: TrackingSettings): SiteRenderContext {
  return {
    name: 'Example charity',
    origin: ORIGIN,
    titlePattern: '{page} | {site}',
    allowIndexing: true,
    defaultSocialImage: null,
    tracking,
    header: null,
    footer: null,
    banner: null,
    menus: {},
    pagesById: {},
    media: {},
    embeds: {},
  }
}

async function serve(page: Page, tracking: TrackingSettings) {
  const doc = { ...emptyPageDoc('Home'), blocks: [{ id: 'b_text0001', type: 'RichText', v: 1, props: { content: richTextFromParagraphs(['Hello.']) } }] }
  const rendered = await renderPageHtml({ doc, pageId: 'pg_home', versionId: 'ver_1', path: '/', site: site(tracking) })
  const js = renderAnalyticsJs(tracking)!
  const google: string[] = []
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (GOOGLE.test(url)) {
      google.push(url)
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
    }
    if (url === `${ORIGIN}/`) return route.fulfill({ status: 200, contentType: 'text/html', body: rendered.html })
    if (url === `${ORIGIN}/analytics.js`) return route.fulfill({ status: 200, contentType: 'application/javascript', body: js })
    return route.fulfill({ status: 404, body: '' })
  })
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' })
  return google
}

/** gtag consent calls in order, as [command, state] pairs. */
async function consentCalls(page: Page) {
  return page.evaluate(() =>
    ((window as unknown as { dataLayer: unknown[] }).dataLayer ?? [])
      .map((entry) => Array.from(entry as ArrayLike<unknown>))
      .filter((args) => args[0] === 'consent')
      .map((args) => [args[1], (args[2] as Record<string, string>).analytics_storage]),
  )
}

const GA4: TrackingSettings = { ga4: 'G-ABC123XYZ', gtm: null, plausible: null, cookiebot: null }

test('consent defaults to denied, nothing loads from Google before Accept, and Accept updates consent', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  const google = await serve(page, GA4)
  const banner = page.getByRole('dialog', { name: 'Cookie consent' })
  await expect(banner).toBeVisible()
  await page.waitForTimeout(300)
  expect(google).toEqual([])
  expect(await consentCalls(page)).toEqual([['default', 'denied']])

  await banner.getByRole('button', { name: 'Accept' }).click()
  await expect(banner).toBeHidden()
  await expect.poll(() => google.length).toBeGreaterThan(0)
  expect(google[0]).toContain('googletagmanager.com/gtag/js?id=G-ABC123XYZ')
  expect(await consentCalls(page)).toEqual([['default', 'denied'], ['update', 'granted']])
  expect(await page.evaluate(() => localStorage.getItem('skewstone-consent'))).toBe('granted')
  expect(errors.filter((e) => /Refused|violates/.test(e))).toEqual([])

  // A returning visitor who accepted is not asked again and the tags load with granted state.
  const google2: string[] = []
  page.on('request', (r) => GOOGLE.test(r.url()) && google2.push(r.url()))
  await page.reload({ waitUntil: 'load' })
  await expect(banner).toBeHidden()
  await expect.poll(() => google2.length).toBeGreaterThan(0)
  expect(await consentCalls(page)).toEqual([['default', 'denied'], ['update', 'granted']])
})

test('Reject keeps consent denied and Google never loads; Tag Manager waits too', async ({ page }) => {
  const google = await serve(page, { ga4: null, gtm: 'GTM-ABC1234', plausible: null, cookiebot: null })
  await page.getByRole('button', { name: 'Reject' }).click()
  await page.waitForTimeout(300)
  expect(google).toEqual([])
  expect(await consentCalls(page)).toEqual([['default', 'denied'], ['update', 'denied']])
  await page.reload({ waitUntil: 'load' })
  await expect(page.getByRole('dialog', { name: 'Cookie consent' })).toBeHidden()
  await page.waitForTimeout(300)
  expect(google).toEqual([])
})

test('tagsBeforeConsent loads Google straight away, but only with consent denied', async ({ page }) => {
  const google = await serve(page, { ...GA4, tagsBeforeConsent: true })
  await expect.poll(() => google.length).toBeGreaterThan(0)
  await expect(page.getByRole('dialog', { name: 'Cookie consent' })).toBeVisible()
  expect(await consentCalls(page)).toEqual([['default', 'denied']])
})

test('consent "none" shows no banner and sets no consent default (owner\'s choice)', async ({ page }) => {
  const google = await serve(page, { ...GA4, consent: 'none' })
  await expect.poll(() => google.length).toBeGreaterThan(0)
  await expect(page.getByRole('dialog', { name: 'Cookie consent' })).toHaveCount(0)
  expect(await consentCalls(page)).toEqual([])
})
