// Section types screen (Spencer, 3 Dec 2026): pure helpers shared by its panes, kept out of the .vue files so they test.
export interface SectionTypeItem {
  type: string
  label: string
  category: string
  plugin?: string
  css: string
  defaults: Record<string, unknown>
  sample: Record<string, unknown>
  /** Liquid Glass (ADR 0027): only on the hookable types. Null glass: on, with the theme's colour. */
  glassKind?: 'button' | 'card' | 'lens'
  glass?: { off?: boolean; tint?: string } | null
}

/** Core types by category, then each plugin's types under "Plugin: <id>", in the order the API sends them. */
export function groupSectionTypes(items: SectionTypeItem[]): [string, SectionTypeItem[]][] {
  const out = new Map<string, SectionTypeItem[]>()
  for (const item of items) {
    const key = item.plugin ? `Plugin: ${item.plugin}` : item.category
    out.set(key, [...(out.get(key) ?? []), item])
  }
  return [...out.entries()]
}

/** The defaults box holds a JSON object. Anything else (bad JSON, an array, a string) is null. */
export function parseDefaults(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text.trim() || '{}') as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** True when the site has its own CSS or defaults for the type (a dot in the list). */
export function hasSiteSettings(item: SectionTypeItem): boolean {
  return !!item.css.trim() || Object.keys(item.defaults).length > 0
}
