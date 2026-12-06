import { describe, expect, it } from 'vitest'
import { StripeDonation } from '../shared/blocks/library'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { emptyPageDoc } from '../shared/page'
import { STRIPE_PAYMENT_LINK_MESSAGE, clientReferenceForPath, isStripePaymentLink, stripeDonationHref } from '../shared/stripe-links'
import { renderPageHtml, type SiteRenderContext } from '../server/services/render'

const registry = createDefaultRegistry()
const BUY = 'https://buy.stripe.com/test_00000000000000'
const DONATE = 'https://donate.stripe.com/test_00000000000000'

function site(): SiteRenderContext {
  return {
    name: 'Test charity',
    origin: 'https://example.org',
    titlePattern: '{page} | {site}',
    allowIndexing: true,
    defaultSocialImage: null,
    tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
    header: null,
    footer: null,
    banner: null,
    menus: {},
    pagesById: {},
    media: {},
    embeds: {},
  }
}

function props(overrides: Record<string, unknown> = {}) {
  return {
    heading: 'Give today',
    intro: 'Each amount opens Stripe.',
    currency: '$',
    tiers: [
      { amount: '25', impact: 'Feeds one animal in care for a day.', href: BUY },
      { amount: '$50', impact: 'Covers a first medical check.', href: 'https://buy.stripe.com/test_00000000000001' },
    ],
    other: { label: 'Other amount', href: DONATE },
    smallPrint: 'Payments are handled by Stripe.',
    ...overrides,
  }
}

function page(body: Record<string, unknown>) {
  const doc = emptyPageDoc('Give')
  doc.blocks = [{ id: 'b_stripe01', type: 'StripeDonation', v: 1, props: body }]
  return doc
}

describe('Stripe Payment Link checks', () => {
  it('accepts buy.stripe.com and donate.stripe.com, and refuses anything else', () => {
    expect(isStripePaymentLink(BUY)).toBe(true)
    expect(isStripePaymentLink(DONATE)).toBe(true)
    expect(isStripePaymentLink('  https://buy.stripe.com/test_00000000000000  ')).toBe(true)
    expect(isStripePaymentLink('https://BUY.STRIPE.COM/test_00000000000000')).toBe(true)
    for (const href of [
      'http://buy.stripe.com/test_00000000000000',
      'https://evil.example/pay',
      'https://buy.stripe.com.evil.com/test_00000000000000',
      'https://notstripe.com/buy.stripe.com',
      'javascript:alert(1)',
      'https://buy.stripe.com',
      'https://buy.stripe.com/',
      'https://user:pass@buy.stripe.com/test_00000000000000',
      'https://checkout.stripe.com/c/pay/cs_test_00000000000000',
      'https://buy.stripe.com:8443/test_00000000000000',
    ]) {
      expect(isStripePaymentLink(href), href).toBe(false)
    }
  })

  it('refuses a bad link with a plain message', () => {
    const checked = registry.validate({
      id: 'b_stripe01',
      type: 'StripeDonation',
      v: 1,
      props: { tiers: [{ amount: '25', impact: 'Feeds one animal in care for a day.', href: 'https://evil.example/pay' }] },
    })
    expect(checked.ok).toBe(false)
    if (!checked.ok) expect(checked.issues.some((issue) => issue.message === STRIPE_PAYMENT_LINK_MESSAGE)).toBe(true)
    const sample = registry.validate({ id: 'b_stripe01', type: 'StripeDonation', v: 1, props: { ...StripeDonation.sample } })
    expect(sample.ok).toBe(true)
  })

  it('keeps the stored URL, and adds the page slug only when asked', () => {
    expect(stripeDonationHref(BUY)).toBe(BUY)
    expect(stripeDonationHref(BUY, 'winter-appeal')).toBe(`${BUY}?client_reference_id=winter-appeal`)
    expect(stripeDonationHref(`${BUY}?prefilled_email=donor%40example.org`, 'winter-appeal')).toBe(
      `${BUY}?prefilled_email=donor%40example.org&client_reference_id=winter-appeal`,
    )
    expect(stripeDonationHref('https://evil.example/pay', 'winter-appeal')).toBeNull()
    expect(clientReferenceForPath('/winter-appeal')).toBe('winter-appeal')
    expect(clientReferenceForPath('/appeals/winter-appeal')).toBe('winter-appeal')
    expect(clientReferenceForPath('/')).toBe('home')
  })
})

describe('Stripe donation section', () => {
  it('renders amount links, an other-amount link and the small print, with no script', async () => {
    const rendered = await renderPageHtml({ doc: page(props()), pageId: 'pg_give', versionId: 'ver_1', path: '/give', site: site() })
    expect(rendered.html).toContain('class="tiers"')
    expect(rendered.html).toContain('class="tier-give"')
    expect(rendered.html).toContain(`href="${BUY}"`)
    expect(rendered.html).toContain('href="https://buy.stripe.com/test_00000000000001"')
    expect(rendered.html).toContain(`href="${DONATE}"`)
    expect(rendered.html).toContain('>$25<')
    expect(rendered.html).toContain('>$50<')
    expect(rendered.html).toContain('Feeds one animal in care for a day.')
    expect(rendered.html).toContain('Other amount')
    expect(rendered.html).toContain('Payments are handled by Stripe.')
    expect(rendered.html).not.toContain('One-time')
    expect(rendered.html).not.toContain('src="/embed.js"')
    expect(rendered.html).not.toContain('js.stripe.com')
    expect(rendered.csp).not.toContain('stripe')
  })

  it('shows one-time and monthly groups, and appends the page slug when asked', async () => {
    const rendered = await renderPageHtml({
      doc: page(props({
        prefillClientReference: true,
        monthly: [{ amount: '10', impact: 'Feeds one animal each month.', href: 'https://buy.stripe.com/test_00000000000002' }],
        tiers: [{ amount: '25', impact: 'Feeds one animal in care for a day.', href: `${BUY}?prefilled_email=donor%40example.org` }],
      })),
      pageId: 'pg_give',
      versionId: 'ver_1',
      path: '/appeals/winter-appeal',
      site: site(),
    })
    expect(rendered.html).toContain('One-time')
    expect(rendered.html).toContain('Monthly')
    expect(rendered.html).toContain('Feeds one animal each month.')
    expect(rendered.html).toContain('client_reference_id=winter-appeal')
    expect(rendered.html).toContain('prefilled_email=donor%40example.org')
    expect(rendered.html).toContain('href="https://buy.stripe.com/test_00000000000002?client_reference_id=winter-appeal"')
    expect(rendered.html).not.toContain('src="/embed.js"')
  })

  it('uses home for the site root, and leaves a bad URL out of the page', async () => {
    const home = await renderPageHtml({
      doc: page(props({ prefillClientReference: true, other: undefined, tiers: [{ amount: '25', impact: 'Feeds one animal in care for a day.', href: BUY }] })),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: site(),
    })
    expect(home.html).toContain(`href="${BUY}?client_reference_id=home"`)
    const skipped = await renderPageHtml({
      doc: page({ heading: 'Give', currency: '£', tiers: [{ amount: '25', impact: 'A warm meal.', href: 'https://evil.example/pay' }] }),
      pageId: 'pg_give',
      versionId: 'ver_1',
      path: '/give',
      site: site(),
    })
    expect(skipped.html).not.toContain('evil.example')
    expect(skipped.html).not.toContain('class="tiers"')
    expect(skipped.html).toContain('Give')
  })
})
