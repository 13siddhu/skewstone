// create-skewstone-plugin: scaffold a Skewstone plugin, then check and pack it. It never signs and never reads a
// signing key. In the repo: `npm run create-plugin -- <dir> ...` and `npm run plugin-check -- <dir>`.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { checkPluginFiles } from '../../../shared/plugins/check'
import { writeTarGz } from '../../../shared/plugins/archive'
import { contentHash } from '../../../shared/plugins/hash'
import { SCAFFOLD_CATEGORIES, scaffoldPlugin, type ScaffoldCategory } from '../../../shared/plugins/scaffold'

const HELP = `Usage:
  create-skewstone-plugin <dir> [--id acme-note] [--name "Acme note"] [--block Note] [--label "Note"]
                                [--category Text] [--heading "Fundraising"] [--description "..."]
  create-skewstone-plugin check <dir> [--pack out.tar.gz]

Creates plugin.json, a template, CSS and a README in <dir>, then checks them.
"check" validates the manifest, templates and CSS, and with --pack writes the archive to install as Self-installed.
Categories: ${SCAFFOLD_CATEGORIES.join(', ')}. This tool never signs; Official packages are signed by the maintainers.`

function arg(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

// The files a package may hold (as plugin-pack reads them). README.md and anything else stay out of the archive.
const PACKAGE_FILE = /(^|\/)plugin\.json$|\.(html|css|svg|png|webp|avif|gif|js)$/i

function readTree(dir: string, root = dir, out = new Map<string, Buffer>()): Map<string, Buffer> {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || name === 'node_modules') continue
    const path = join(dir, name)
    const rel = relative(root, path).split('\\').join('/')
    if (statSync(path).isDirectory()) readTree(path, root, out)
    else if (PACKAGE_FILE.test(rel)) out.set(rel, readFileSync(path))
  }
  return out
}

/** Check a folder; print the problems. Returns the exit code. */
export function check(dir: string, pack?: string, log = console.log, err = console.error): number {
  const files = readTree(dir)
  const result = checkPluginFiles(files)
  if (!result.ok) {
    for (const issue of result.issues) err(`✗ ${issue.path}: ${issue.message}`)
    return 1
  }
  log(`✓ ${result.manifest.id} ${result.manifest.version}: ${result.manifest.blocks.length} block(s) pass the manifest, template and CSS checks.`)
  if (pack) {
    const records = [...files.entries()].map(([path, bytes]) => ({ path, bytes }))
    const out = resolve(pack)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, writeTarGz(records))
    log(`archive: ${out}\ncontentHash: ${contentHash(records).hex}`)
  }
  log('The full test render runs when the builder installs it (Settings, Plugins). It installs as Self-installed.')
  return 0
}

export function main(argv: string[], log = console.log, err = console.error): number {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    log(HELP)
    return argv.length ? 0 : 2
  }
  if (argv[0] === 'check') {
    const dir = argv[1]
    if (!dir || dir.startsWith('-')) {
      err('Usage: create-skewstone-plugin check <dir> [--pack out.tar.gz]')
      return 2
    }
    return check(resolve(dir), arg(argv, '--pack'), log, err)
  }
  const dir = resolve(argv[0]!)
  if (existsSync(dir) && readdirSync(dir).length) {
    err(`${dir} is not empty. Pick a new folder.`)
    return 2
  }
  let files: Record<string, string>
  try {
    files = scaffoldPlugin({
      id: arg(argv, '--id') ?? basename(dir).toLowerCase(),
      name: arg(argv, '--name'),
      block: arg(argv, '--block'),
      label: arg(argv, '--label'),
      category: arg(argv, '--category') as ScaffoldCategory | undefined,
      heading: arg(argv, '--heading'),
      description: arg(argv, '--description'),
    })
  } catch (error) {
    err(error instanceof Error ? error.message : String(error))
    return 2
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
    log(`created ${join(dir, path)}`)
  }
  return check(dir, undefined, log, err)
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : ''
if (invoked.endsWith('cli.ts') || invoked.endsWith('cli.mjs') || invoked.endsWith('create-skewstone-plugin')) process.exitCode = main(process.argv.slice(2))
