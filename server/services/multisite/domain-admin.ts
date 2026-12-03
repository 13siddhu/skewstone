// The Domains screen (multisite stage 8, manual mode): a site's addresses, the DNS records for a new one, and the
// changes people may make. Site admins add, remove and choose the primary; only a platform operator puts an address
// live (confirm) or marks it failed, because a live address changes the install-wide edge. Site #1's address is still
// set in Settings → General (install.db mirrors it), so it is read-only here. Every change syncs the edge config.
import { eq } from 'drizzle-orm'
import { can } from '../../../shared/roles'
import { sites } from '../../db/schema'
import type { ActingAs, ServiceCtx } from '../context'
import { audit } from '../audit'
import { AppError, forbidden } from '../errors'
import { domainProvider } from './domain-provider'
import { addCustomDomain, confirmDomain, failDomain, listDomains, removeDomain, setPrimaryDomain, type DomainRow } from './domains'
import { syncEdgeConfig } from './edge-sync'
import { useMultisite, type Multisite } from './state'

function multisite(): Multisite {
  const ms = useMultisite()
  if (!ms) throw new AppError('not_set_up', 'Domains need multisite to be switched on for this builder.')
  return ms
}

function requireAdmin(actor: ActingAs) {
  if (!can(actor, 'settings.manage')) throw forbidden('Only a site admin can manage domains.')
}

function requireEditable(ms: Multisite, ctx: ServiceCtx) {
  if (ctx.siteId === ms.legacySiteId) throw new AppError('invalid_state', 'This site\'s address is set in Settings → General.')
}

function view(ms: Multisite, siteId: string, row: DomainRow) {
  const builtin = listDomains(ms.install, siteId).find((d) => d.kind === 'builtin' && d.status === 'active')
  const provider = domainProvider()
  return {
    id: row.id,
    hostname: row.hostname,
    kind: row.kind,
    role: row.role,
    status: row.status,
    verifiedAt: row.verified_at,
    reason: row.status === 'failed' && row.verification ? ((JSON.parse(row.verification) as { reason?: string }).reason ?? null) : null,
    records: row.status === 'active' ? [] : provider.records(row, builtin?.hostname ?? null),
  }
}

export function listSiteDomains(ctx: ServiceCtx, actor: ActingAs) {
  requireAdmin(actor)
  const ms = multisite()
  return {
    provider: domainProvider().name,
    editable: ctx.siteId !== ms.legacySiteId,
    operatorConfirms: domainProvider().operatorConfirms,
    domains: listDomains(ms.install, ctx.siteId).map((d) => view(ms, ctx.siteId, d)),
  }
}

type Change = 'add' | 'confirm' | 'fail' | 'primary' | 'remove'

export function changeSiteDomain(ctx: ServiceCtx, actor: ActingAs, change: Change, input: { id?: string; hostname?: string; reason?: string }) {
  requireAdmin(actor)
  if (actor.agent) throw forbidden('Domains are changed by a person, not an agent token.')
  const ms = multisite()
  requireEditable(ms, ctx)
  if ((change === 'confirm' || change === 'fail') && !actor.isOperator) throw forbidden('Only a platform operator can put an address live or mark it failed.')
  let row: DomainRow | null = null
  if (change === 'add') row = addCustomDomain(ms.install, ctx.siteId, input.hostname ?? '', { rootDomain: ms.rootDomain })
  else if (change === 'confirm') row = confirmDomain(ms.install, ctx.siteId, input.id ?? '')
  else if (change === 'fail') row = failDomain(ms.install, ctx.siteId, input.id ?? '', input.reason?.trim() || 'Marked failed by an operator.')
  else if (change === 'primary') row = setPrimaryDomain(ms.install, ctx.siteId, input.id ?? '')
  else removeDomain(ms.install, ctx.siteId, input.id ?? '')
  // Keep the site file's primary domain (canonical links, sitemap, robots.txt) in step with install.db; it applies
  // from the next publish.
  const primary = (ms.install.prepare('SELECT primary_host FROM sites WHERE id = ?').get(ctx.siteId) as { primary_host: string | null } | undefined)?.primary_host ?? null
  if (primary) ctx.db.update(sites).set({ primaryDomain: primary }).where(eq(sites.id, ctx.siteId)).run()
  audit(ctx, actor, `domain.${change}`, { type: 'domain', id: row?.id ?? input.id ?? '' }, { hostname: row?.hostname ?? null })
  syncEdgeConfig(ms)
  return listSiteDomains(ctx, actor)
}
