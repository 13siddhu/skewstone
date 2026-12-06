// Stripe Payment Links only. The donation section stores these URLs and renders them as
// ordinary links. There is no Stripe API, no secret, and no visitor script.
import { z } from 'zod'

export const STRIPE_PAYMENT_LINK_MESSAGE = 'Use an https link on buy.stripe.com or donate.stripe.com.'

const PAYMENT_LINK_HOSTS = new Set(['buy.stripe.com', 'donate.stripe.com'])

/** True for an https Payment Link on buy.stripe.com or donate.stripe.com, with a real path. */
export function isStripePaymentLink(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 2048) return false
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username || url.password) return false
  if (url.port && url.port !== '443') return false
  if (!PAYMENT_LINK_HOSTS.has(url.hostname)) return false
  if (url.pathname.length <= 1) return false
  return true
}

export const stripePaymentLink = z
  .string()
  .trim()
  .max(2048, { message: STRIPE_PAYMENT_LINK_MESSAGE })
  .refine(isStripePaymentLink, { message: STRIPE_PAYMENT_LINK_MESSAGE })

/**
 * The page slug Stripe can store on the Checkout Session (`client_reference_id`).
 * Home (`/`) has an empty slug, so it uses `home`. Stripe keeps letters, numbers, dashes and underscores, up to 200 characters.
 */
export function clientReferenceForPath(path: string): string {
  const last = path.split('/').filter(Boolean).pop() ?? ''
  const safe = last.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 200)
  return safe || 'home'
}

/**
 * The link to write. When a client reference is passed, `client_reference_id` is set and any other query params stay.
 * Returns null when the URL is not a Payment Link, so a bad value is never written into the page.
 */
export function stripeDonationHref(href: string, clientReferenceId?: string): string | null {
  const trimmed = href.trim()
  if (!isStripePaymentLink(trimmed)) return null
  if (!clientReferenceId) return trimmed
  const url = new URL(trimmed)
  url.searchParams.set('client_reference_id', clientReferenceId)
  return url.toString()
}
