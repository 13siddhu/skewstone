import { readFileSync, existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { builderCsp } from '../server/utils/builder-csp'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string>; overrides?: Record<string, string> }

describe('liquid glass preview (ADR 0026)', () => {
  it('uses the vendored tarballs only, so the build never needs the npm registry for them', () => {
    for (const name of ['@unkn0wn1/liquid-glass-vue', '@unkn0wn1/liquid-glass-nuxt']) {
      const spec = pkg.dependencies[name]
      expect(spec).toMatch(/^file:vendor\/liquid-glass\/.+\.tgz$/)
      expect(existsSync(new URL(`../${spec!.slice('file:'.length)}`, import.meta.url))).toBe(true)
    }
    // The Nuxt module depends on the Vue package by version; the override points that at the vendored copy.
    expect(pkg.overrides?.['@unkn0wn1/liquid-glass-vue']).toBe(pkg.dependencies['@unkn0wn1/liquid-glass-vue'])
  })

  it('keeps the package CSS to the preview page, away from the builder', () => {
    const config = read('nuxt.config.ts')
    expect(config).toContain("'@unkn0wn1/liquid-glass-nuxt'")
    expect(config).toMatch(/liquidGlass:\s*\{\s*css:\s*false\s*\}/)
    const page = read('app/pages/showcase.vue')
    expect(page).toContain("import '@unkn0wn1/liquid-glass-vue/style.css'")
    expect(page).toContain('GlassButtonGroup')
    expect(page).toContain('GlassActionButton')
    expect(page).toContain('nothing is charged')
    // Public showcase (6 Dec 2026): the banner says it is a demo with fictional content.
    expect(page).toContain('Public Skewstone demo')
    expect(page).toContain('are fictional')
    expect(page).toContain('[data-glass-item][aria-pressed="true"]')
    expect(page).toContain('.gp-set[data-state="success"] canvas')
    expect(page).toContain('brightness(0.42)')
    expect(page).toContain('transform-origin: left center')
    for (const file of ['app/layouts/default.vue', 'app/layouts/builder.vue', 'app/app.vue']) expect(read(file)).not.toContain('liquid-glass')
  })

  it('is a public page that does not turn into a per-site builder route', () => {
    expect(read('app/middleware/auth.global.ts')).toContain("to.path === '/showcase'")
    expect(read('nuxt.config.ts')).toContain("page.path !== '/showcase'")
  })

  it('needs nothing beyond the builder content policy: inline SVG as data: images, no blob scripts or eval', () => {
    const csp = builderCsp('n')
    expect(csp).toContain("img-src 'self' data:")
    expect(csp).not.toMatch(/script-src[^;]*(unsafe-eval|blob:|data:)/)
    expect(csp).not.toContain('worker-src')
  })
})
