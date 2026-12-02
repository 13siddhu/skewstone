// Hosted fonts: a short curated list of self-hosted fonts (docs/06-setup-wizard.md: "no third-party font loading";
// docs/17-testing-and-budgets.md: at most 2 families, 4 files, font-display: swap). The files ship with the platform
// (assets/fonts, embedded by scripts/fonts-gen.ts) and are written to /fonts/ in every release that uses them.

export const HOSTED_FONT_KEYS = ['source-serif-4', 'inter', 'atkinson-hyperlegible'] as const
export type HostedFontKey = (typeof HOSTED_FONT_KEYS)[number]

export interface HostedFont {
  family: string
  /** A complete font-family value: the hosted family first, then close system fallbacks. */
  stack: string
  kind: 'serif' | 'sans'
  files: { weight: 400 | 700; file: string }[]
}

const files = (key: string) => [400, 700].map((weight) => ({ weight: weight as 400 | 700, file: `${key}-latin-${weight}-normal.woff2` }))

export const HOSTED_FONTS: Record<HostedFontKey, HostedFont> = {
  'source-serif-4': { family: 'Source Serif 4', stack: '"Source Serif 4", Georgia, "Times New Roman", serif', kind: 'serif', files: files('source-serif-4') },
  inter: { family: 'Inter', stack: 'Inter, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', kind: 'sans', files: files('inter') },
  'atkinson-hyperlegible': { family: 'Atkinson Hyperlegible', stack: '"Atkinson Hyperlegible", system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', kind: 'sans', files: files('atkinson-hyperlegible') },
}

/** At most two families on a site (the font budget). */
export const HOSTED_FONT_MAX = 2

/** Public path of a hosted font file, on the builder and on every published site. */
export const hostedFontPath = (file: string) => `/fonts/${file}`

/** The files a list of hosted fonts needs, without duplicates. */
export function hostedFontFiles(keys: readonly HostedFontKey[] | undefined): string[] {
  return [...new Set((keys ?? []).flatMap((k) => HOSTED_FONTS[k]?.files.map((f) => f.file) ?? []))]
}

/** @font-face rules for the chosen hosted fonts. Empty when there are none. */
export function hostedFontFaceCss(keys: readonly HostedFontKey[] | undefined): string {
  const rules: string[] = []
  for (const key of new Set(keys ?? [])) {
    const font = HOSTED_FONTS[key]
    if (!font) continue
    for (const f of font.files) {
      rules.push(`@font-face{font-family:"${font.family}";font-style:normal;font-weight:${f.weight};font-display:swap;src:url("${hostedFontPath(f.file)}") format("woff2")}`)
    }
  }
  return rules.length ? rules.join('\n') + '\n' : ''
}
