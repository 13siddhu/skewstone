// Multisite stage 1 (ADR 0025): a static guard. Site paths come from the resolver in
// server/services/multisite/site-paths.ts, so new server code must not read the path env vars directly. Later stages
// extend this list (getOnlySite in stage 2, module-level per-site state in stage 4).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
// Start-up reads the database path once; the demo root derives from it. Both go away with the SiteRuntime (stage 2).
const ALLOWED = new Set(['server/services/multisite/site-paths.ts', 'server/plugins/01.database.ts', 'server/services/demo-sandbox.ts'])
const PATTERN = /process\.env\.SITEBUILDER_(DB_PATH|MEDIA_DIR|SITE_ROOT)\b/

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(ts|mts|vue)$/.test(name) ? [p] : []
  })
}

describe('multisite static guard', () => {
  it('no server code reads SITEBUILDER_DB_PATH, _MEDIA_DIR or _SITE_ROOT outside the path resolver', () => {
    const offenders = files(join(ROOT, 'server'))
      .map((p) => relative(ROOT, p).split('\\').join('/'))
      .filter((rel) => !ALLOWED.has(rel) && PATTERN.test(readFileSync(join(ROOT, rel), 'utf8')))
    expect(offenders).toEqual([])
  })
})
