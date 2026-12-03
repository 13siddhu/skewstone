// The site's CSS for one section type (component_settings). Core types are scoped to [data-sb-type="Quote"];
// plugin types (with a slash) to [data-sb-plugin="acme-note/Note"], the same hook as the package's own CSS.
import { CORE_BLOCK_TYPE, sanitizeCss } from './sanitize'
import { PLUGIN_STORED_TYPE } from '../plugins/html-allow'

export function isComponentType(type: string): boolean {
  return CORE_BLOCK_TYPE.test(type) || PLUGIN_STORED_TYPE.test(type)
}

/** Check (returns the text) or emit (returns scoped CSS). Throws CssRejected with a line and column. */
export function componentCss(type: string, css: string, mode: 'check' | 'emit'): string {
  if (type.includes('/')) return sanitizeCss(css, { scope: 'plugin', pluginType: type, mode })
  return sanitizeCss(css, { scope: 'type', blockType: type, mode })
}
