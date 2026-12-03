// Sections screen (Spencer, 3 Dec 2026 16:29): a main-menu item with list, preview and CSS/defaults panes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { groupSectionTypes, hasSiteSettings, parseDefaults, type SectionTypeItem } from '../app/utils/section-types'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const item = (over: Partial<SectionTypeItem>): SectionTypeItem => ({ type: 'Quote', label: 'Quote', category: 'Text', css: '', defaults: {}, sample: {}, ...over })

describe('section type helpers', () => {
  it('groups core types by category and plugin types by plugin, keeping order', () => {
    const groups = groupSectionTypes([item({ type: 'Hero', category: 'Headers' }), item({}), item({ type: 'Faq' }), item({ type: 'acme/Note', plugin: 'acme' })])
    expect(groups.map(([name, rows]) => [name, rows.map((r) => r.type)])).toEqual([['Headers', ['Hero']], ['Text', ['Quote', 'Faq']], ['Plugin: acme', ['acme/Note']]])
  })

  it('accepts only a JSON object for defaults', () => {
    expect(parseDefaults('')).toEqual({})
    expect(parseDefaults('{"text":"Hi"}')).toEqual({ text: 'Hi' })
    expect(parseDefaults('[1]')).toBeNull()
    expect(parseDefaults('"x"')).toBeNull()
    expect(parseDefaults('{bad')).toBeNull()
  })

  it('marks types with site CSS or defaults', () => {
    expect(hasSiteSettings(item({}))).toBe(false)
    expect(hasSiteSettings(item({ css: 'a{}' }))).toBe(true)
    expect(hasSiteSettings(item({ defaults: { text: 'x' } }))).toBe(true)
  })
})

describe('where the screen lives', () => {
  // .vue files import Nuxt globals, so they are read as text here.
  it('is a Content item in the main menu, after Site parts, for editors and up', () => {
    expect(read('app/components/builder/AppShell.vue')).toMatch(/to: '\/site-parts'[^\n]*\n\s*\{ to: '\/sections', label: 'Sections'[^}]*template\.edit/)
    expect(read('app/utils/settings-areas.ts')).not.toContain('/settings/components')
  })

  it('uses the full width, and the old Settings address redirects on the same site', () => {
    expect(read('app/layouts/builder.vue')).toContain("path.value === '/sections'")
    expect(read('app/pages/settings/components.vue')).toMatch(/navigateTo\(site \? `\/s\/\$\{site\}\/sections` : '\/sections', \{ replace: true \}\)/)
  })

  it('has three panes and a full-screen toggle that Esc leaves', () => {
    const page = read('app/pages/sections/index.vue')
    for (const pane of ['<TypeList', '<PreviewPane', '<StyleForm']) expect(page).toContain(pane)
    const preview = read('app/components/sections/PreviewPane.vue')
    expect(preview).toContain('requestFullscreen')
    expect(preview).toContain("event.key === 'Escape'")
  })

  it('ships nginx with room for edge site variables', () => {
    expect(read('deploy/nginx.conf.template')).toMatch(/^# .*\nvariables_hash_bucket_size 128;\nvariables_hash_max_size 4096;/)
  })
})
