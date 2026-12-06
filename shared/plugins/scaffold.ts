// The plugin starter: a minimal, valid plugin package as text files. Pure (no fs), so the CLI
// (create-skewstone-plugin), the agent tools and tests all use the same files. Nothing here signs.
import { CORE_VERSION } from './semver'

export const SCAFFOLD_CATEGORIES = ['Headers', 'Text', 'Media', 'Lists', 'Calls to action', 'Embeds'] as const
export type ScaffoldCategory = (typeof SCAFFOLD_CATEGORIES)[number]

export interface ScaffoldInput {
  /** Package id: a letter, then lowercase letters, numbers or hyphens (2 to 32). */
  id: string
  name?: string
  /** Block type, capitalised (for example Note). */
  block?: string
  label?: string
  category?: ScaffoldCategory
  /** Optional Add-panel heading of the plugin's own (needs core 0.1.1+). */
  heading?: string
  description?: string
}

const ID_RE = /^[a-z][a-z0-9-]{1,31}$/
const BLOCK_RE = /^[A-Z][A-Za-z0-9]{0,39}$/

export function scaffoldProblems(input: ScaffoldInput): string[] {
  const out: string[] = []
  if (!ID_RE.test(input.id)) out.push('id: use a letter, then lowercase letters, numbers or hyphens (2 to 32).')
  if (input.block !== undefined && !BLOCK_RE.test(input.block)) out.push('block: start with a capital letter; letters and numbers only.')
  if (input.category !== undefined && !SCAFFOLD_CATEGORIES.includes(input.category)) out.push(`category: use one of ${SCAFFOLD_CATEGORIES.join(', ')}.`)
  if (input.name !== undefined && (input.name.trim().length < 1 || input.name.length > 60)) out.push('name: 1 to 60 characters.')
  if (input.label !== undefined && (input.label.trim().length < 1 || input.label.length > 40)) out.push('label: 1 to 40 characters.')
  return out
}

function title(id: string): string {
  return id.split('-').map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w)).join(' ')
}

/** The core range a new package should declare: this core's minor line. */
export function starterCoreRange(core: string = CORE_VERSION): string {
  const [major = '0', minor = '1'] = core.split('.')
  return `>=${core} <${major}.${Number(minor) + 1}.0`
}

/** Files for a new plugin, keyed by path inside the package. Throws on bad input. */
export function scaffoldPlugin(input: ScaffoldInput): Record<string, string> {
  const problems = scaffoldProblems(input)
  if (problems.length) throw new Error(problems.join(' '))
  const block = input.block ?? 'Note'
  const file = block.toLowerCase()
  const name = input.name?.trim() || title(input.id)
  const label = input.label?.trim() || name
  const article = /^[aeiou]/i.test(label) ? 'An' : 'A'
  const cls = `${input.id}-${file}`
  const manifest = {
    id: input.id,
    name,
    version: '0.1.0',
    sitebuilder: starterCoreRange(),
    permissions: ['blocks'],
    csp: { img: [], frame: [], script: [], connect: [], font: [] },
    blocks: [
      {
        type: block,
        v: 1,
        label,
        category: input.category ?? 'Text',
        ...(input.heading ? { heading: input.heading } : {}),
        props: {
          type: 'object',
          fields: {
            heading: { type: 'string', max: 80, required: true },
            text: { type: 'string', max: 400, required: true },
          },
        },
        template: `${file}.html`,
        css: `${file}.css`,
        example: { heading: 'A short heading', text: 'One or two sentences that say what this section is for.' },
        agent: { writable: true, describe: input.description?.slice(0, 200) || `${article} ${label.toLowerCase()} section with a heading and a short text.` },
      },
    ],
    head: [],
  }
  return {
    'plugin.json': `${JSON.stringify(manifest, null, 2)}\n`,
    [`${file}.html`]: `<section>\n  <div class="${cls}">\n    <h2>{{heading}}</h2>\n    <p>{{text}}</p>\n  </div>\n</section>\n`,
    [`${file}.css`]: `.${cls} {\n  width: min(100% - 2 * var(--space), var(--max));\n  margin: 0 auto;\n  padding: var(--section-y) 0;\n}\n.${cls} h2 { margin: 0 0 0.5rem; }\n.${cls} p { color: var(--muted); max-width: 40rem; }\n`,
    'README.md': `# ${name}\n\nA Skewstone plugin (declarative: a manifest, a logic-less template and CSS).\n\n- \`plugin.json\`: the manifest. Block type \`${input.id}/${block}\`, category \`${manifest.blocks[0]!.category}\`.\n- \`${file}.html\`: the template. Text in \`{{...}}\` is escaped. No \`style\`, \`href\`, \`src\` or event attributes.\n- \`${file}.css\`: scoped to this block when a page is drawn. Use the theme variables (\`var(--accent)\`, \`var(--space)\`).\n\nCheck and pack: \`npx create-skewstone-plugin check .\` (add \`--pack ${input.id}-0.1.0.tar.gz\`).\nInstall it in the builder under Settings, Plugins. It shows as Self-installed. Official packages are signed separately by the Skewstone maintainers.\n`,
  }
}
