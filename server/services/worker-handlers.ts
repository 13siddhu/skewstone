// Job handlers for one site, and the multisite drain across sites (ADR 0009, ADR 0025 stage 6). Used by the worker plugin.
import { createBackupHandler, ensureBackupScheduled, resolveBackupStore } from './backup'
import { createPurgeCacheHandler } from './cloudflare'
import { createWebhookHandler } from './agent/webhook'
import { createMediaImportHandler } from './agent/media'
import { createEmailHandler, resolveMailer } from './email'
import { createMediaRenditionsHandler } from './media'
import { createPublishHandler } from './publish'
import { createFileReleaseWriter } from './release'
import { runJobsOnce, type JobHandlers } from './jobs'
import type { Multisite } from './multisite/state'
import { activeSites } from './site-pool'
import type { SiteRuntime } from './site-runtime'
import { mediaDir, siteRoot } from '../utils/state'

const skipped = (what: string) => ({ run: () => ({ skipped: `${what} is not built yet` }) })

export function buildHandlers(runtime?: SiteRuntime, perSiteBackups = false): JobHandlers {
  const root = runtime?.paths.root ?? siteRoot()
  const media = runtime ? () => runtime.paths.media : mediaDir
  return {
  publish: createPublishHandler(createFileReleaseWriter(root, runtime ? { mediaDir: runtime.paths.media } : {})),
  // Mail goes through resolveMailer: Gmail when connected, otherwise the file outbox in development.
  send_email: createEmailHandler({
    getMailer: resolveMailer,
    baseUrl: process.env.SITEBUILDER_ORIGIN ?? 'http://localhost:3000',
  }),
  purge_cache: createPurgeCacheHandler(),
  agent_webhook: createWebhookHandler(),
  agent_media_import: createMediaImportHandler(media()),
  media_renditions: createMediaRenditionsHandler(media()),
  run_checks: skipped('Rendered-page checks'),
  render_preview: skipped('Preview rendering'),
  backup: createBackupHandler({ mediaDir: media, getStore: () => resolveBackupStore(process.env, perSiteBackups ? runtime!.siteId : undefined) }),
  bin_cleanup: skipped('Bin clean-up'),
  }
}

/** Run queued jobs for every active v2 site. Exported for tests. */
export async function drainOtherSites(ms: Multisite, cache: Map<string, JobHandlers>, opts: { backups?: boolean } = {}): Promise<void> {
  for (const site of activeSites(ms.install)) {
    if (site.storageRef === 'legacy') continue
    try {
      const rt = ms.pool.get(site)
      let h = cache.get(site.id)
      if (!h) cache.set(site.id, (h = buildHandlers(rt, true)))
      const ctx = rt.ctx()
      if (opts.backups !== false) ensureBackupScheduled(ctx)
      while (await runJobsOnce(ctx, h)) {}
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', msg: 'worker', siteId: site.id, error: String(error) }))
    }
  }
}
