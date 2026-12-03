// Multisite: edge/sites.conf follows install.db without a manual step; nginx reloads behind nginx -t.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { edgeTarget, syncEdgeConfig } from '../../server/services/multisite/edge-sync'
import { openInstallDb } from '../../server/services/multisite/phase1'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
function root() {
  const d = mkdtempSync(join(tmpdir(), 'edge-sync-'))
  dirs.push(d)
  return d
}

describe('edge sync', () => {
  it('is off until <data>/edge exists, and off with SITEBUILDER_EDGE_SYNC=0', () => {
    const dataRoot = root()
    expect(edgeTarget({ dataRoot }, {})).toBeNull()
    mkdirSync(join(dataRoot, 'edge'))
    expect(edgeTarget({ dataRoot }, {})).toEqual({ dir: join(dataRoot, 'edge'), sitesRoot: '/var/lib/sitebuilder/sites' })
    expect(edgeTarget({ dataRoot }, { SITEBUILDER_EDGE_SYNC: '0' })).toBeNull()
  })

  it('writes only when install.db changes what nginx should serve', () => {
    const dataRoot = root()
    mkdirSync(join(dataRoot, 'edge'))
    const install = openInstallDb(join(dataRoot, 'install.db'))
    try {
      expect(syncEdgeConfig({ install, dataRoot }, {})).toBe(true)
      expect(syncEdgeConfig({ install, dataRoot }, {})).toBe(false)
      install.prepare("INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES ('site_harbour01', 'harbour', 'Harbour', 'active', 'v2', '2026-12-03T00:00:00Z')").run()
      install.prepare("INSERT INTO domains (id, site_id, hostname, kind, role, status, verification, created_at) VALUES ('dom_h1', 'site_harbour01', 'harbour.skewstone.com', 'builtin', 'primary', 'active', '{}', '2026-12-03T00:00:00Z')").run()
      expect(syncEdgeConfig({ install, dataRoot }, {})).toBe(true)
      expect(readFileSync(join(dataRoot, 'edge', 'sites.conf'), 'utf8')).toContain('server_name harbour.skewstone.com;')
      install.prepare("UPDATE sites SET status = 'archived' WHERE id = 'site_harbour01'").run()
      expect(syncEdgeConfig({ install, dataRoot }, {})).toBe(true)
      expect(readFileSync(join(dataRoot, 'edge', 'sites.conf'), 'utf8')).not.toContain('harbour.skewstone.com')
    } finally {
      install.close()
    }
  })

  it('the nginx entrypoint reloads on edge and per-site map changes, behind nginx -t', () => {
    const entry = readFileSync('deploy/nginx-entrypoint.sh', 'utf8')
    expect(entry).toContain('"$EDGE"/*.conf "$SITES"/*/current "$SITES"/*/current/*.map')
    expect(entry).toMatch(/\[ "\$edge" != "\$prev_edge" \]/)
    expect(entry).toMatch(/if ! nginx -t; then[\s\S]*not reloading/)
    expect(readFileSync('deploy/nginx.conf.template', 'utf8')).toContain('variables_hash_bucket_size 128;')
  })
})

describe('edge sync plugin', () => {
  it('looks multisite up on every tick (the database plugin sets it up asynchronously)', () => {
    const src = readFileSync('server/plugins/05.edge-sync.ts', 'utf8')
    expect(src).not.toMatch(/if \(!ms\) return/)
    expect(src).toMatch(/const tick = \(\) => \{\s*const ms = useMultisite\(\)/)
  })
})
