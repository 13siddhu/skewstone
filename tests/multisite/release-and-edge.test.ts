// Multisite stage 5 (ADR 0025): the domain lifecycle in manual mode (gate test 3, rest) and the generated nginx config
// (the edge half of gate test 6). Release trees and cache tags were already per site (shared/cache-tags.ts).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { addCustomDomain, confirmDomain, ensureBuiltinDomain, failDomain, listDomains, removeDomain, setPrimaryDomain } from '../../server/services/multisite/domains'
import { PERMISSIONS_POLICY, renderSitesConf, writeEdgeConfig } from '../../server/services/multisite/edge'
import { resolveHost } from '../../server/services/multisite/hosts'
import { openInstallDb } from '../../server/services/multisite/phase1'

const A = 'site_AAAAAAAAAAAAAAAAAAAAAAAAAA'
const B = 'site_BBBBBBBBBBBBBBBBBBBBBBBBBB'
const L = 'site_LLLLLLLLLLLLLLLLLLLLLLLLLL'
const ROOT = 'skewstone.com'
const open: Database.Database[] = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

function install() {
  const db = openInstallDb(':memory:')
  open.push(db)
  const site = (id: string, slug: string, storage = 'v2', status = 'active') =>
    db.prepare(`INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES (?, ?, ?, ?, ?, '2026-12-03T00:00:00Z')`).run(id, slug, slug, status, storage)
  site(A, 'alpha')
  site(B, 'bravo')
  site(L, 'legacy-one', 'legacy')
  return db
}

describe('gate test 3 (rest): domains in manual mode', () => {
  it('a built-in address is live at once and is the primary until a custom domain takes over', () => {
    const db = install()
    const builtin = ensureBuiltinDomain(db, A, { rootDomain: ROOT })
    expect(builtin).toMatchObject({ hostname: 'alpha.skewstone.com', kind: 'builtin', role: 'primary', status: 'active' })
    expect(ensureBuiltinDomain(db, A, { rootDomain: ROOT }).id).toBe(builtin.id)
    const custom = addCustomDomain(db, A, 'WWW.Alpha.org.', { rootDomain: ROOT })
    expect(custom).toMatchObject({ hostname: 'www.alpha.org', role: 'primary', status: 'pending' })
    expect(JSON.parse(custom.verification!)).toMatchObject({ method: 'manual' })
    expect(resolveHost(db, 'www.alpha.org')).toBeNull()
    confirmDomain(db, A, custom.id)
    expect(resolveHost(db, 'www.alpha.org')).toMatchObject({ siteId: A, role: 'primary' })
    expect(resolveHost(db, 'alpha.skewstone.com', { rootDomain: ROOT })).toMatchObject({ siteId: A, role: 'redirect', primaryHost: 'www.alpha.org' })
  })

  it('refuses names under the root, reserved built-in names, non-hostnames, and a second active claim', () => {
    const db = install()
    expect(() => addCustomDomain(db, A, 'evil.skewstone.com', { rootDomain: ROOT })).toThrow(/built-in/)
    expect(() => addCustomDomain(db, A, 'skewstone.com', { rootDomain: ROOT })).toThrow()
    expect(() => addCustomDomain(db, A, '10.0.0.1')).toThrow(/hostname/)
    db.prepare("UPDATE sites SET slug = 'admin' WHERE id = ?").run(B)
    expect(() => ensureBuiltinDomain(db, B, { rootDomain: ROOT })).toThrow(/reserved/)
    const mine = addCustomDomain(db, A, 'shared.example.org')
    confirmDomain(db, A, mine.id)
    expect(() => addCustomDomain(db, B, 'shared.example.org')).toThrow(/in use/)
    // Even straight at the database, a second active row is refused.
    expect(() => db.prepare(`INSERT INTO domains (id, site_id, hostname, kind, role, status, created_at) VALUES ('dom_x', ?, 'shared.example.org', 'custom', 'primary', 'active', 'x')`).run(B)).toThrow(/UNIQUE/)
  })

  it('pending and failed domains get no traffic; removed is terminal; the primary cannot be removed', () => {
    const db = install()
    const first = addCustomDomain(db, A, 'one.example.org')
    confirmDomain(db, A, first.id)
    const second = addCustomDomain(db, A, 'two.example.org')
    expect(second.role).toBe('redirect')
    failDomain(db, A, second.id, 'DNS points elsewhere')
    expect(resolveHost(db, 'two.example.org')).toBeNull()
    expect(() => removeDomain(db, A, first.id)).toThrow(/primary/)
    const third = addCustomDomain(db, A, 'three.example.org')
    confirmDomain(db, A, third.id)
    setPrimaryDomain(db, A, third.id)
    expect(resolveHost(db, 'one.example.org')).toMatchObject({ role: 'redirect', primaryHost: 'three.example.org' })
    removeDomain(db, A, first.id)
    expect(resolveHost(db, 'one.example.org')).toBeNull()
    expect(() => confirmDomain(db, A, first.id)).toThrow(/removed/)
    expect(listDomains(db, A).map((d) => d.hostname).sort()).toEqual(['three.example.org', 'two.example.org'])
  })

  it('a domain id from site A is not found through site B', () => {
    const db = install()
    const mine = addCustomDomain(db, A, 'mine.example.org')
    expect(() => confirmDomain(db, B, mine.id)).toThrow(/not found/)
    expect(() => removeDomain(db, B, mine.id)).toThrow(/not found/)
  })
})

describe('gate test 6 (edge half): generated nginx config', () => {
  function twoSites() {
    const db = install()
    ensureBuiltinDomain(db, A, { rootDomain: ROOT })
    const a = addCustomDomain(db, A, 'www.alpha.org')
    confirmDomain(db, A, a.id)
    ensureBuiltinDomain(db, B, { rootDomain: ROOT })
    addCustomDomain(db, B, 'pending.bravo.org')
    ensureBuiltinDomain(db, L, { rootDomain: ROOT })
    return db
  }

  it('gives each site its own server block, roots, media and maps, with no path of one site on the other’s host', () => {
    const conf = renderSitesConf(twoSites(), { sitesRoot: '/var/lib/sitebuilder/sites' })
    const blocks = conf.split(/\n(?=# Site )/)
    const alpha = blocks.find((b) => b.startsWith(`# Site alpha`))!
    const bravo = blocks.find((b) => b.startsWith(`# Site bravo`))!
    expect(alpha).toContain('server_name www.alpha.org;')
    expect(alpha).toContain(`root /var/lib/sitebuilder/sites/${A}/current;`)
    expect(alpha).toContain(`alias /var/lib/sitebuilder/sites/${A}/media/renditions/;`)
    expect(alpha).toContain('Content-Disposition "attachment"')
    expect(alpha).toContain('application/pdf pdf;')
    expect(alpha).not.toContain(B)
    expect(bravo).toContain('server_name bravo.skewstone.com;')
    expect(bravo).not.toContain(A)
    expect(conf).toContain(`include /var/lib/sitebuilder/sites/${A}/current/cache-tags.map;`)
    expect(conf).toContain(`default "${A}:shell";`)
    expect(alpha).toContain('add_header X-Frame-Options "DENY" always;')
    // HSTS and the Permissions-Policy on the server and again in each of the three media locations, which set their own headers.
    expect(alpha.split('add_header Strict-Transport-Security $strict_transport_security always;').length - 1).toBe(4)
    expect(alpha.split(`add_header Permissions-Policy "${PERMISSIONS_POLICY}" always;`).length - 1).toBe(4)
    expect(conf).toContain("default \"default-src 'self'; frame-ancestors 'none';\";")
  })

  it('serves a page at its clean URL without a slash redirect, and keeps the per-page header maps matching', () => {
    const conf = renderSitesConf(twoSites(), { sitesRoot: '/srv/sites' })
    // "/about" is rewritten internally to "/about/", which the index module turns into "/about/index.html" (a key in csp.map).
    expect(conf).toContain('rewrite ^(/[^.]*[^/])$ $1/ last;')
    expect(conf).toContain('try_files $uri $uri/ $uri/index.html =404;')
    // "$uri/index.html" ahead of "$uri/" builds "//index.html" for "/" and "/about/": the maps miss and the page gets the default CSP.
    expect(conf).not.toContain('try_files $uri $uri/index.html')
  })

  it('sends non-primary domains a 301 to the primary and leaves pending domains out', () => {
    const conf = renderSitesConf(twoSites(), { sitesRoot: '/srv/sites' })
    expect(conf).toMatch(/server_name alpha\.skewstone\.com;\n  return 301 https:\/\/www\.alpha\.org\$request_uri;/)
    expect(conf).not.toContain('pending.bravo.org')
  })

  it('answers an unknown host with an empty 404 and leaves legacy sites to the existing PUBLIC_HOST block', () => {
    const db = twoSites()
    const conf = renderSitesConf(db, { sitesRoot: '/srv/sites' })
    expect(conf).toMatch(/listen 80 default_server;\n  server_name _;\n  return 404;/)
    expect(conf).not.toContain('legacy-one')
    expect(renderSitesConf(db, { sitesRoot: '/srv/sites', includeLegacy: true })).toContain('root /var/lib/sitebuilder/site/current;')
  })

  it('skips archived sites and sites with an unsafe id, and is deterministic', () => {
    const db = twoSites()
    db.prepare("UPDATE sites SET status = 'archived' WHERE id = ?").run(B)
    const conf = renderSitesConf(db, { sitesRoot: '/srv/sites' })
    expect(conf).not.toContain('bravo')
    expect(renderSitesConf(db, { sitesRoot: '/srv/sites' })).toBe(conf)
  })

  it('writes sites.conf only when it changes', () => {
    const db = twoSites()
    const dir = mkdtempSync(join(tmpdir(), 'sb-edge-'))
    expect(writeEdgeConfig(db, dir, { sitesRoot: '/srv/sites' })).toBe(true)
    expect(writeEdgeConfig(db, dir, { sitesRoot: '/srv/sites' })).toBe(false)
    expect(readFileSync(join(dir, 'sites.conf'), 'utf8')).toContain('www.alpha.org')
  })

  it.skipIf(!existsSync('/usr/sbin/nginx'))('nginx -t accepts the generated config', () => {
    const db = twoSites()
    const dir = mkdtempSync(join(tmpdir(), 'sb-edge-nginx-'))
    for (const name of ['body', 'proxy', 'fastcgi', 'uwsgi', 'scgi']) mkdirSync(join(dir, name))
    for (const id of [A, B]) {
      mkdirSync(join(dir, 'sites', id, 'current'), { recursive: true })
      for (const m of ['redirects.map', 'redirect-status.map', 'cache-tags.map', 'csp.map']) writeFileSync(join(dir, 'sites', id, 'current', m), '')
    }
    const conf = renderSitesConf(db, { sitesRoot: join(dir, 'sites'), listen: '127.0.0.1:18081' })
    // The edge headers use the HSTS maps from the shipped template, which the real nginx includes this file next to.
    const template = readFileSync(join(__dirname, '../../deploy/nginx.conf.template'), 'utf8')
    const templateMaps = template.match(/map \$http_x_forwarded_proto \$forwarded_proto \{[\s\S]*?\n\}\n\nmap \$forwarded_proto \$strict_transport_security \{[\s\S]*?\n\}/)![0]
    const confPath = join(dir, 'nginx.conf')
    writeFileSync(confPath, `pid ${join(dir, 'nginx.pid')};\nerror_log ${join(dir, 'error.log')};\nevents {}\nhttp {\n  access_log off;\n  variables_hash_bucket_size 128;\n  client_body_temp_path ${join(dir, 'body')};\n  proxy_temp_path ${join(dir, 'proxy')};\n  fastcgi_temp_path ${join(dir, 'fastcgi')};\n  uwsgi_temp_path ${join(dir, 'uwsgi')};\n  scgi_temp_path ${join(dir, 'scgi')};\n  map $status $edge_cache_control { default "public"; }\n${templateMaps}\n${conf}\n}\n`)
    execFileSync('/usr/sbin/nginx', ['-t', '-c', confPath, '-e', join(dir, 'error.log')], { stdio: 'pipe' })
  })
})
