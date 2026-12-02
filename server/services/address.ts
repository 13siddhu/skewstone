// One rule for every way a page goes live (builder, API, assistant, agent token): it must have an address.
// Spencer, 2 Dec 2026: "a page must have a location before it's published. It doesn't matter if that's a placeholder,
// test page or what, the API call should error if that value has not been set." Any address counts; nothing is confirmed.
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

/**
 * True when the page has an address set. Any value counts (a placeholder, /test, a long id): only an empty one does
 * not. The home page is the one page whose own slug is empty (it lives at "/").
 */
export function hasAddress(page: { path?: string | null; slug?: string | null; parentId?: string | null }): boolean {
  const path = (page.path ?? '').trim()
  if (!path) return false
  if ((page.slug ?? '').trim()) return true
  return path === '/' && !page.parentId
}

/** Every publish of a page runs this first. The error tells the caller to set an address (its slug). */
export function assertHasAddress(page: { path?: string | null; slug?: string | null; parentId?: string | null }, label = 'This page'): void {
  if (hasAddress(page)) return
  throw new AppError(
    'validation_failed',
    `${label} has no address yet, so it cannot be published. Set one first (any address will do, a placeholder is fine).`,
    [{ path: 'slug', message: 'Give the page an address before it is published.' }],
    { needs_address: true },
  )
}
