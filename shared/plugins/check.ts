// Static checks for a plugin package: the manifest, each block's template and CSS. No rendering, no network, no
// signing. Shared by the plugin starter CLI (create-skewstone-plugin), the agent tools and the install path, which adds a
// test render on top (server/services/plugins/render-check.ts).
import { CssRejected, cssIssueMessage, sanitizeCss } from '../css/sanitize'
import type { FieldIssue } from '../issues'
import { parseManifest, type PluginManifest } from './manifest'
import { compileObjectSchema } from './schema-subset'
import { compileTemplate, TemplateRejected, type TemplateSetting } from './template'

export type PluginCheck = { ok: true; manifest: PluginManifest } | { ok: false; issues: FieldIssue[] }

export function settingInfo(manifest: PluginManifest): { values: Record<string, unknown>; kinds: TemplateSetting[] } {
  const values: Record<string, unknown> = {}
  const kinds: TemplateSetting[] = []
  if (!manifest.settings) return { values, kinds }
  const compiled = compileObjectSchema(manifest.settings, { path: 'settings', mode: 'settings' })
  for (const field of compiled.settingsFields) {
    if (field.hasDefault) values[field.key] = field.defaultValue
  }
  const rawFields = manifest.settings && typeof manifest.settings === 'object' ? (manifest.settings as { fields?: unknown }).fields : undefined
  if (rawFields && typeof rawFields === 'object') {
    for (const [name, field] of Object.entries(rawFields)) {
      if (!field || typeof field !== 'object') continue
      const type = (field as { type?: unknown }).type
      if (type === 'string' || type === 'number' || type === 'boolean' || type === 'enum') kinds.push({ name, type })
    }
  }
  return { values, kinds }
}

function utf8(bytes: Buffer | undefined): string | null {
  if (!bytes) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Check plugin files (path to bytes or text). Returns the parsed manifest, or every problem found with its path. */
export function checkPluginFiles(input: ReadonlyMap<string, Buffer | string> | Record<string, string>): PluginCheck {
  const entries = input instanceof Map ? [...input.entries()] : Object.entries(input)
  const files = new Map(entries.map(([path, value]) => [path, typeof value === 'string' ? Buffer.from(value, 'utf8') : value]))
  const manifestText = utf8(files.get('plugin.json'))
  if (manifestText === null) return { ok: false, issues: [{ path: 'plugin.json', message: 'Add plugin.json (UTF-8 JSON).' }] }
  let raw: unknown
  try {
    raw = JSON.parse(manifestText)
  } catch {
    return { ok: false, issues: [{ path: 'plugin.json', message: 'plugin.json is not valid JSON.' }] }
  }
  const parsed = parseManifest(raw, files)
  if (!parsed.ok) return parsed
  const manifest = parsed.value.manifest
  const settings = settingInfo(manifest)
  const issues: FieldIssue[] = []
  for (const block of manifest.blocks) {
    const source = utf8(files.get(block.template))
    if (source === null) {
      issues.push({ path: block.template, message: 'This template is missing or not UTF-8.' })
      continue
    }
    if (block.css) {
      const css = utf8(files.get(block.css))
      if (css === null) issues.push({ path: block.css, message: 'This CSS file is missing or not UTF-8.' })
      else {
        try {
          sanitizeCss(css, { scope: 'plugin', pluginType: `${manifest.id}/${block.type}`, mode: 'check' })
        } catch (error) {
          if (error instanceof CssRejected) issues.push({ path: block.css, message: cssIssueMessage(error) })
          else throw error
        }
      }
    }
    const compiled = compileObjectSchema(block.props, { path: 'props', mode: 'block' })
    try {
      compileTemplate(source, { fields: compiled.fields, computed: block.computed, settings: settings.kinds, imageSlots: block.imageSlots })
    } catch (error) {
      if (error instanceof TemplateRejected) issues.push({ path: block.template, message: `Line ${error.line}, column ${error.column}: ${error.message}` })
      else throw error
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, manifest }
}
