// One rule for every consumer (builder GUI, agent API, in-app assistant): a page is published only to an address the
// person has given or confirmed. The GUI sends what is in its address box; an agent sends the address it confirmed
// with the person (confirm_url). Either a path ("/spring-appeal") or the full https URL on the site's domain.
import { eq } from 'drizzle-orm'
import { sites } from '../db/schema'
import type { ServiceCtx } from './context'
import { AppError } from './errors'

function siteDomain(ctx: ServiceCtx): string | null {
  return ctx.db.select({ d: sites.primaryDomain }).from(sites).where(eq(sites.id, ctx.siteId)).get()?.d ?? null
}

/** Where a page goes live, as shown to the person: the full URL when the site has a domain, else the path. */
export function liveAddress(ctx: ServiceCtx, path: string): string {
  const domain = siteDomain(ctx)
  // Product paths have no trailing slash (/spring-appeal); the address shown has one, as the site serves it.
  return domain ? `https://${domain}${path === '/' ? '/' : `${path}/`}` : path
}

function toPath(ctx: ServiceCtx, given: string): string | null {
  const v = given.trim()
  if (!v) return null
  let path = v
  if (/^https?:\/\//i.test(v)) {
    let u: URL
    try {
      u = new URL(v)
    } catch {
      return null
    }
    const domain = siteDomain(ctx)
    if (!domain || u.host.toLowerCase() !== domain) return null
    path = u.pathname
  }
  if (!path.startsWith('/')) return null
  return path.replace(/\/+$/, '') || '/'
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * "A page is not live until it has a url" (Spencer, 2 Dec 2026 02:51). A public URL is a real path: not empty, not the
 * reserved prefix /_test/ (nothing is served there), and not a path whose last part is only a UUID (a GUID test page). The slug createPage
 * defaults from the page name counts as set.
 */
export function isPublicPath(path: string | null | undefined): boolean {
  const p = (path ?? '').trim().replace(/\/+$/, '') || (path?.trim() === '/' ? '/' : '')
  if (!p) return false
  if (p === '/') return true
  if (!p.startsWith('/')) return false
  if (p === '/_test' || p.startsWith('/_test/')) return false
  const last = p.split('/').at(-1) ?? ''
  return !UUID.test(last)
}

/** The one business rule every publish path runs before a page goes live: it needs a public URL. */
export function assertPublicUrl(ctx: ServiceCtx, path: string | null | undefined, label = 'This page'): void {
  if (isPublicPath(path)) return
  const shown = path ? liveAddress(ctx, path) : 'no address'
  throw new AppError(
    'validation_failed',
    `${label} has no public URL yet (${shown} is only a test address), so it is not live. Give it a real address (its slug) first, then publish.`,
    [{ path: 'slug', message: 'Give the page a public address before it goes live.' }],
    { needs_public_url: true },
  )
}

/** Throw confirmation_required unless every page path is among the given/confirmed addresses. */
export function assertConfirmedAddresses(ctx: ServiceCtx, paths: string[], given: string[], field = 'address'): void {
  const ok = new Set(given.map((g) => toPath(ctx, g)).filter((p): p is string => !!p))
  const missing = paths.filter((p) => !ok.has(p))
  if (!missing.length) return
  const addresses = missing.map((p) => liveAddress(ctx, p))
  const message = given.some((g) => g.trim())
    ? `That is not where the page goes live. Confirm ${addresses.join(', ')}.`
    : `A page needs its address confirmed before it is published: ${addresses.join(', ')}.`
  throw new AppError('confirmation_required', message, [{ path: field, message: 'Give or confirm the live address.' }], { confirm_url: addresses.length === 1 ? addresses[0] : addresses })
}
