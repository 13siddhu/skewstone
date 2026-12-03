// Multisite stage 1 (ADR 0025, ADR 0021 "Disk layout"): where a site's database, media and published files live.
//
// The only place that turns a site into paths. `legacy` is today's single install: the database file the server was
// started with, and the media and site-root env overrides, exactly as before, so site #1 never moves. `v2` is the
// layout for new sites: <data>/sites/<site-id>/{site.db,media,releases…}. The site id is opaque and checked here so
// it can never climb out of the data root. Pure: no file is touched.
import { dirname, join } from 'node:path'

export type StorageRef = 'legacy' | 'v2'

export interface SitePaths {
  /** The site's SQLite file. */
  db: string
  /** Uploaded originals and renditions. */
  media: string
  /** `releases/` and the `current` symlink live here. */
  root: string
}

type PathEnv = { SITEBUILDER_MEDIA_DIR?: string; SITEBUILDER_SITE_ROOT?: string; [key: string]: string | undefined }

/** Today's paths for the one site on this install, given the database file it was opened from. */
export function legacySitePaths(dbFile: string, env: PathEnv = process.env): SitePaths {
  const dataRoot = dbFile === ':memory:' ? '.data' : dirname(dbFile)
  return {
    db: dbFile,
    media: env.SITEBUILDER_MEDIA_DIR ?? join(dataRoot, 'media'),
    root: env.SITEBUILDER_SITE_ROOT ?? dataRoot,
  }
}

const SITE_ID = /^site_[A-Za-z0-9]{6,64}$/

/** True when a site id is safe to use as a directory name (generated ids only: `site_` and letters or digits). */
export function isSafeSiteId(id: string): boolean {
  return SITE_ID.test(id)
}

/** The v2 layout: one directory per site under the install's data root. */
export function v2SitePaths(dataRoot: string, siteId: string): SitePaths {
  if (!isSafeSiteId(siteId)) throw new Error(`"${siteId}" is not a valid site id for a directory.`)
  const dir = join(dataRoot, 'sites', siteId)
  return { db: join(dir, 'site.db'), media: join(dir, 'media'), root: dir }
}

/** A site's paths from its `install.db` row. */
export function sitePaths(
  site: { id: string; storageRef: StorageRef },
  opts: { dataRoot: string; legacyDbFile: string; env?: PathEnv },
): SitePaths {
  if (site.storageRef === 'legacy') return legacySitePaths(opts.legacyDbFile, opts.env)
  if (site.storageRef === 'v2') return v2SitePaths(opts.dataRoot, site.id)
  throw new Error(`Unknown storage_ref "${String((site as { storageRef: unknown }).storageRef)}".`)
}
