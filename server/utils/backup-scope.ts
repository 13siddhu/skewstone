// What one install-wide backup covers in this process: install.db, site #1 (the legacy site file) and, on a multisite
// install, every v2 site under the data root.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { maybeInstallOf } from '../services/install-db'
import { useMultisite } from '../services/multisite/state'
import type { PerformInput } from '../services/backup'
import type { ServiceCtx } from '../services/context'
import { tryDefaultRuntime } from './state'

export function backupScope(): (Pick<PerformInput, 'install' | 'legacy' | 'dataRoot'> & { legacyCtx: ServiceCtx; legacySiteId: string }) | null {
  const rt = tryDefaultRuntime()
  if (!rt) return null
  const install = maybeInstallOf(rt.ctx())
  if (!install) return null
  const ms = useMultisite()
  const dataRoot = ms?.dataRoot ?? process.env.SITEBUILDER_SITES_DATA_ROOT ?? dirname(install.name)
  return { install, legacy: { siteId: rt.siteId, paths: rt.paths, sqlite: rt.handle.sqlite }, dataRoot, legacyCtx: rt.ctx(), legacySiteId: rt.siteId }
}

let version: string | null = null
/** The app version for the manifest: package.json in the working folder (/app in the image), else "unknown". */
export function appVersion(): string {
  if (version) return version
  try {
    version = String(JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version ?? 'unknown')
  } catch {
    version = process.env.npm_package_version ?? 'unknown'
  }
  return version
}
