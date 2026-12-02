// Nothing serves /_test/<uuid>/ (a public preview route needs a security review, ADR open question). So agents must
// never be told it exists: no `test_url` in any reply, and no instruction, tool text or doc that points at it. The
// only legitimate mentions are docs that say plainly it is reserved and not served.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasAddress } from '../server/services/address'
import { callOperation } from '../server/services/agent/operations'
import { updateSettings } from '../server/services/settings'
import { world } from './agent-helpers'

const root = join(__dirname, '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.nuxt', '.output', 'build', '.git', 'migrations'].includes(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|vue|md|json)$/.test(name)) out.push(p)
  }
  return out
}

const shipped = ['server', 'app', 'shared', 'docs', 'docs-site', 'scripts'].flatMap((d) => walk(join(root, d)))

describe('the /_test/ preview address is not offered to anyone', () => {
  it('no code or doc mentions a test_url field', () => {
    const hits = shipped.filter((f) => /test_url/.test(readFileSync(f, 'utf8'))).map((f) => relative(root, f))
    expect(hits).toEqual([])
  })

  it('/_test/ appears only in a line that says it is reserved and not served', () => {
    const bad: string[] = []
    for (const f of shipped) {
      const rel = relative(root, f)
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/\/_test\b/.test(line) && !/reserved/i.test(line)) bad.push(`${rel}:${i + 1}`)
      })
    }
    expect(bad).toEqual([])
  })

  it('a new page change tells the agent about the builder preview and never about a test address', async () => {
    const w = await world()
    updateSettings(w.ctx, w.admin, { primaryDomain: 'flyingsquirrels.skewstone.com' })
    const r = callOperation(w.ctx, w.agent, 'create_page', { title: 'Spring appeal', page_type: 'standard', slug: 'spring', sections: [], reason: 'Test of the reply shape' }) as any
    expect(r.change).not.toHaveProperty('test_url')
    expect(r.change).not.toHaveProperty('test_url_note')
    expect(r.change.draft_preview_path).toMatch(/^\/settings\/agents\/changes\//)
    expect(JSON.stringify(r)).not.toContain('/_test')
  })

  it('any address counts for the publish rule, a test-looking one included (Spencer, 2 Dec 2026)', () => {
    expect(hasAddress({ path: '/placeholder', slug: 'placeholder' })).toBe(true)
    expect(hasAddress({ path: '/test/0b9d1b9e-6c1f-4d7e-9c55-0d3a1c2b4e5f', slug: '0b9d1b9e-6c1f-4d7e-9c55-0d3a1c2b4e5f', parentId: 'pg_1' })).toBe(true)
    expect(hasAddress({ path: '/', slug: '', parentId: null })).toBe(true)
    expect(hasAddress({ path: '', slug: '' })).toBe(false)
    expect(hasAddress({ path: '/about/', slug: '', parentId: 'pg_1' })).toBe(false)
  })
})
