// Compiled plugin blocks for the process. renderPageHtml does not read the database.
import type { ComputedField, PluginHead } from '../../../shared/plugins/manifest'
import type { CompiledTemplate } from '../../../shared/plugins/template'
import type { ComputedValue } from '../../../shared/plugins/compute'
import { currentSandbox } from '../demo-sandbox'

export interface PluginBlockRuntime {
  storedType: string
  pluginId: string
  css: string
  /** The site's own CSS for this plugin (Settings, Plugins), emitted after the package's. */
  siteCss?: string
  head: PluginHead[]
  csp: { img: string[]; frame: string[]; connect: string[]; font: string[]; script?: string[] }
  /** Public paths of this plugin's same-origin scripts, once per plugin on a page. */
  scripts?: string[]
  settings: Record<string, unknown>
  computed: ComputedField[]
  imageSlots?: Record<string, { width: number; height: number }>
  render: CompiledTemplate
}

// Multisite stage 4 (ADR 0025): runtimes are kept per site, so site A's plugin blocks never appear on or clash with
// site B's, and two versions of one plugin can be loaded at once. `current` is the default (legacy) site's map, read by
// callers that do not say which site they mean.
const bySite = new Map<string, Map<string, PluginBlockRuntime>>()
let defaultSite: string | null = null
let current = new Map<string, PluginBlockRuntime>()

/** Which site the site-less calls mean (site #1). Set at boot. */
export function setDefaultPluginSite(siteId: string | null): void {
  defaultSite = siteId
}

export function replacePluginRuntimes(blocks: readonly PluginBlockRuntime[], siteId?: string): void {
  const next = new Map<string, PluginBlockRuntime>()
  for (const block of blocks) next.set(block.storedType, block)
  if (siteId) bySite.set(siteId, next)
  if (!siteId || defaultSite === null || siteId === defaultSite) current = next
}

export function clearPluginRuntimes(siteId?: string): void {
  if (siteId) {
    bySite.delete(siteId)
    if (siteId !== defaultSite && defaultSite !== null) return
  } else {
    bySite.clear()
  }
  current = new Map()
}

export function getPluginRuntime(storedType: string, siteId?: string): PluginBlockRuntime | undefined {
  // In demo mode each visitor's plugins live in their own sandbox database, not in the process map.
  const sandbox = currentSandbox()
  if (sandbox) return sandbox.plugins?.runtimes.get(storedType)
  if (siteId) {
    const site = bySite.get(siteId)
    if (site) return site.get(storedType)
  }
  return current.get(storedType)
}

/** A site's plugin blocks for a render context, or undefined when that site has no loaded map (then the default applies). */
export function pluginRuntimesFor(siteId: string): Record<string, PluginBlockRuntime> | undefined {
  if (currentSandbox()) return undefined
  const site = bySite.get(siteId)
  return site ? Object.fromEntries(site) : undefined
}

export type { ComputedValue }
