// Multisite stage 1 (ADR 0025): the resolver half of gate test 3. A request host resolves to a site through install.db,
// and everything doubtful resolves to nothing (the caller answers an empty 404, never another site's content).
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { openInstallDb } from '../../server/services/multisite/phase1'
import { isReservedSiteSlug, resolveHost } from '../../server/services/multisite/hosts'

const A = 'site_AAAAAAAAAAAAAAAAAAAAAAAAAA'
const B = 'site_BBBBBBBBBBBBBBBBBBBBBBBBBB'
const C = 'site_CCCCCCCCCCCCCCCCCCCCCCCCCC'
const ROOT = 'skewstone.com'

const open: Database.Database[] = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

let n = 0
function site(db: Database.Database, id: string, slug: string, status = 'active', storage = 'legacy') {
  db.prepare(`INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES (?, ?, ?, ?, ?, '2026-12-03T00:00:00Z')`).run(id, slug, slug, status, storage)
}
function domain(db: Database.Database, siteId: string, hostname: string, opts: { role?: string; status?: string; kind?: string } = {}) {
  n += 1
  db.prepare(`INSERT INTO domains (id, site_id, hostname, kind, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    `dom_${n}`, siteId, hostname, opts.kind ?? 'custom', opts.role ?? 'primary', opts.status ?? 'active', `2026-12-03T00:00:${String(n).padStart(2, '0')}Z`,
  )
}
function install() {
  const db = openInstallDb(':memory:')
  open.push(db)
  site(db, A, 'riverside')
  site(db, B, 'skewstone-www', 'active', 'v2')
  site(db, C, 'old-site', 'archived', 'v2')
  domain(db, A, 'riverside.example.org')
  domain(db, A, 'www.riverside.example.org', { role: 'redirect' })
  domain(db, A, 'riverside.skewstone.com', { kind: 'builtin', role: 'redirect' })
  domain(db, B, 'skewstone-www.skewstone.com', { kind: 'builtin' })
  domain(db, B, 'new.example.net', { status: 'pending' })
  domain(db, B, 'failed.example.net', { status: 'failed' })
  domain(db, B, 'gone.example.net', { status: 'removed' })
  domain(db, C, 'old.example.org')
  domain(db, A, 'www.skewstone.com', { kind: 'builtin' })
  return db
}

describe('hosts: resolve a request host to a site (gate test 3, resolver half)', () => {
  it('resolves an active primary domain to its site and paths kind', () => {
    expect(resolveHost(install(), 'riverside.example.org', { rootDomain: ROOT })).toEqual({
      siteId: A, slug: 'riverside', storageRef: 'legacy', hostname: 'riverside.example.org', role: 'primary', primaryHost: 'riverside.example.org',
    })
  })
  it('normalises case, port, trailing dot and punycode before matching', () => {
    const db = install()
    for (const raw of ['RIVERSIDE.example.ORG', 'riverside.example.org:8448', 'riverside.example.org.', ' riverside.example.org ']) {
      expect(resolveHost(db, raw)?.siteId).toBe(A)
    }
    domain(db, B, 'xn--bcher-kva.example')
    expect(resolveHost(db, 'bücher.example')?.siteId).toBe(B)
  })
  it('reports a redirect domain with the primary host to send the visitor to', () => {
    const m = resolveHost(install(), 'www.riverside.example.org', { rootDomain: ROOT })
    expect(m).toMatchObject({ siteId: A, role: 'redirect', primaryHost: 'riverside.example.org' })
  })
  it('resolves a built-in address under the root', () => {
    expect(resolveHost(install(), 'skewstone-www.skewstone.com', { rootDomain: ROOT })).toMatchObject({ siteId: B, storageRef: 'v2', role: 'primary' })
  })
  it('gives pending, failed and removed domains no traffic', () => {
    const db = install()
    for (const host of ['new.example.net', 'failed.example.net', 'gone.example.net']) expect(resolveHost(db, host)).toBeNull()
  })
  it('gives an archived site no traffic', () => {
    expect(resolveHost(install(), 'old.example.org')).toBeNull()
  })
  it('never resolves the built-in root itself, reserved names under it, or nested labels', () => {
    const db = install()
    expect(resolveHost(db, 'skewstone.com', { rootDomain: ROOT })).toBeNull()
    expect(resolveHost(db, 'www.skewstone.com', { rootDomain: ROOT })).toBeNull()
    expect(resolveHost(db, 'a.riverside.skewstone.com', { rootDomain: ROOT })).toBeNull()
    expect(isReservedSiteSlug('Admin')).toBe(true)
    expect(isReservedSiteSlug('riverside')).toBe(false)
  })
  it('resolves unknown, empty, IP-literal and malformed hosts to nothing', () => {
    const db = install()
    for (const raw of [undefined, null, '', 'unknown.example.com', '127.0.0.1', '[::1]', 'localhost', 'riverside.example.org/evil', 'a b.example', '-bad.example.org']) {
      expect(resolveHost(db, raw as string)).toBeNull()
    }
  })
  it('refuses a second active claim on a hostname at the database', () => {
    const db = install()
    expect(() => domain(db, B, 'riverside.example.org')).toThrow(/UNIQUE/)
    domain(db, B, 'riverside.example.org', { status: 'pending' })
    expect(resolveHost(db, 'riverside.example.org')?.siteId).toBe(A)
  })
})
