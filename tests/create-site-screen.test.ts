// Create-site screen: operator-only Settings area, slug suggestion matching the server.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { areaVisible } from '../app/utils/area-visibility'
import { suggestSlug } from '../app/utils/site-slug'
import { siteSlug } from '../server/services/multisite/phase1'

describe('create-site screen', () => {
  it('shows Sites to platform operators only', () => {
    const sites = { need: 'system.read' as const, operatorOnly: true }
    expect(areaVisible(sites, { role: 'admin', isOperator: false })).toBe(false)
    expect(areaVisible({ need: 'users.manage' }, { role: 'admin', isOperator: false })).toBe(true)
    expect(areaVisible(sites, { role: 'none', isOperator: true })).toBe(true)
    expect(readFileSync('app/utils/settings-areas.ts', 'utf8')).toMatch(/to: '\/settings\/sites'.*operatorOnly: true/)
  })
  it('suggests the same address name the server would', () => {
    for (const n of ['Harbour Food Bank', 'Café — Ünïcode!', '  --x--  ']) expect(suggestSlug(n)).toBe(siteSlug(n).replace(/^site$/, ''))
  })
  it('posts to the operator-gated sites API', () => {
    const page = readFileSync('app/pages/settings/sites.vue', 'utf8')
    expect(page).toContain("api<{ siteId: string; slug: string }>('/sites', { method: 'POST'")
    expect(readFileSync('server/api/v1/sites/index.post.ts', 'utf8')).toContain('if (!actor.isOperator)')
  })
})
