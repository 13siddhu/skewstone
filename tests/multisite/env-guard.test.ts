// Multisite stages 1–2 (ADR 0025): static guards. Site paths come from the resolver in
// server/services/multisite/site-paths.ts; getOnlySite is retired; siteIdOfFile (one site per file) lives on SiteRuntime.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
// Start-up still reads the database path once; the demo root derives from it.
const ENV_ALLOWED = new Set(['server/services/multisite/site-paths.ts', 'server/plugins/01.database.ts', 'server/services/demo-sandbox.ts'])
const ENV_PATTERN = /process\.env\.SITEBUILDER_(DB_PATH|MEDIA_DIR|SITE_ROOT)\b/

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return files(p)
    return /\.(ts|mts|vue)$/.test(name) ? [p] : []
  })
}

function rels() {
  return files(join(ROOT, 'server')).map((p) => relative(ROOT, p).split('\\').join('/'))
}

describe('multisite static guard', () => {
  it('no server code reads SITEBUILDER_DB_PATH, _MEDIA_DIR or _SITE_ROOT outside the path resolver', () => {
    const offenders = rels().filter((rel) => !ENV_ALLOWED.has(rel) && ENV_PATTERN.test(readFileSync(join(ROOT, rel), 'utf8')))
    expect(offenders).toEqual([])
  })

  it('getOnlySite is gone from the server and the scripts', () => {
    const scripts = files(join(ROOT, 'scripts')).map((p) => relative(ROOT, p).split('\\').join('/'))
    const offenders = [...rels(), ...scripts].filter((rel) => /\bgetOnlySite\b/.test(readFileSync(join(ROOT, rel), 'utf8')))
    expect(offenders).toEqual([])
  })
})
