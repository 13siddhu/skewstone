// How a custom domain gets verified and certified (ADR 0021 Decision 5). Manual mode now: the screen lists the DNS
// records to create, and a platform operator confirms by hand. Cloudflare for SaaS (custom hostnames on the Skewstone
// zone) will be a second provider behind this same interface; it is deferred and makes no Cloudflare calls today.
import type { DomainRow } from './domains'

export interface DnsRecord {
  type: 'CNAME' | 'TXT'
  name: string
  value: string
  note: string
}

export interface DomainProvider {
  readonly name: 'manual' | 'cloudflare-saas'
  /** The records the site owner creates at their DNS host, for a domain that is not live yet. */
  records(row: Pick<DomainRow, 'hostname' | 'verification' | 'kind' | 'status'>, target: string | null): DnsRecord[]
  /** True when an operator confirms by hand (manual); false when the provider checks DNS and issues the certificate. */
  readonly operatorConfirms: boolean
}

function token(verification: string | null): string | null {
  try {
    return (verification ? (JSON.parse(verification) as { token?: string }).token : null) ?? null
  } catch {
    return null
  }
}

export const manualProvider: DomainProvider = {
  name: 'manual',
  operatorConfirms: true,
  records(row, target) {
    if (row.kind === 'builtin') return []
    const out: DnsRecord[] = []
    if (target) out.push({ type: 'CNAME', name: row.hostname, value: target, note: 'Points the address at this site. For a bare domain (example.org), use your DNS host\'s CNAME flattening or ALIAS record.' })
    const t = token(row.verification)
    if (t) out.push({ type: 'TXT', name: `_skewstone.${row.hostname}`, value: t, note: 'Shows the domain is yours. An operator checks it before the address goes live.' })
    return out
  },
}

/** The provider in use. Only manual exists today (SITEBUILDER_DOMAIN_PROVIDER is reserved for cloudflare-saas). */
export function domainProvider(): DomainProvider {
  return manualProvider
}
