// Hosted fonts (shared/fonts.ts): a brand can turn on up to two self-hosted families; nothing loads from a third party.
import { describe, expect, it } from 'vitest'
import { HOSTED_FONT_DATA } from '../server/services/fonts-data'
import { brandContrastChecks, defaultBrandDoc, validateBrandDoc } from '../shared/brand'
import { HOSTED_FONTS, HOSTED_FONT_KEYS, hostedFontFaceCss, hostedFontFiles } from '../shared/fonts'
import { DEFAULT_THEME_TOKENS, themeCssFromTokens } from '../shared/theme-css'
import { formatMoney, groupThousands } from '../shared/amounts'

describe('hosted fonts', () => {
  it('ships every listed file, as WOFF2', () => {
    for (const file of hostedFontFiles([...HOSTED_FONT_KEYS])) {
      const bytes = Buffer.from(HOSTED_FONT_DATA[file] ?? '', 'base64')
      expect(bytes.subarray(0, 4).toString('latin1'), file).toBe('wOF2')
    }
  })

  it('accepts every hosted family and warns when more than two are on', () => {
    const base = defaultBrandDoc()
    const ok = validateBrandDoc({ ...base, fonts: { body: HOSTED_FONTS.inter.stack, heading: HOSTED_FONTS['source-serif-4'].stack, hosted: ['inter', 'source-serif-4'] } })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(brandContrastChecks(ok.doc).warnings.filter((issue) => issue.path === 'fonts.hosted')).toEqual([])
    const three = validateBrandDoc({ ...base, fonts: { ...base.fonts, hosted: ['inter', 'source-serif-4', 'atkinson-hyperlegible'] } })
    expect(three.ok).toBe(true)
    if (three.ok) {
      const warnings = brandContrastChecks(three.doc).warnings.filter((issue) => issue.path === 'fonts.hosted')
      expect(warnings.map((issue) => issue.message)).toEqual(['This site loads 3 hosted fonts. More than 2 slows the first page.'])
    }
    expect(validateBrandDoc({ ...base, fonts: { ...base.fonts, hosted: ['comic-sans'] } }).ok).toBe(false)
    // Leaving it out is the same as before: no font files, no @font-face.
    expect(defaultBrandDoc().fonts.hosted).toBeUndefined()
    expect(brandContrastChecks(defaultBrandDoc()).warnings.filter((issue) => issue.path === 'fonts.hosted')).toEqual([])
  })

  it('adds same-origin @font-face rules with font-display swap, and nothing when none are chosen', () => {
    const css = themeCssFromTokens(DEFAULT_THEME_TOKENS, { body: HOSTED_FONTS.inter.stack, heading: null, hosted: ['inter'] })
    expect(css).toContain('@font-face{font-family:"Inter"')
    expect(css).toContain('src:url("/fonts/inter-latin-400-normal.woff2") format("woff2")')
    expect(css).toContain('font-display:swap')
    expect(css).not.toMatch(/https?:\/\//)
    expect(hostedFontFaceCss(undefined)).toBe('')
    expect(themeCssFromTokens(DEFAULT_THEME_TOKENS, { body: 'system-ui', heading: null })).not.toContain('@font-face')
  })
})

describe('money', () => {
  it('groups plain thousands and leaves everything else alone', () => {
    expect(groupThousands('3200')).toBe('3,200')
    expect(groupThousands('1250000')).toBe('1,250,000')
    expect(groupThousands('12500.50')).toBe('12,500.50')
    expect(groupThousands('950')).toBe('950')
    expect(groupThousands('87,400')).toBe('87,400')
    expect(groupThousands('TBC')).toBe('TBC')
    expect(formatMoney('£', '3200')).toBe('£3,200')
    expect(formatMoney('£', '£3200')).toBe('£3200')
  })
})
