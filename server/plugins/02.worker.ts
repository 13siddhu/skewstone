// The job worker loop, inside the builder process (ADR 0009). Off with SITEBUILDER_WORKER=0.
import { createBackupHandler, ensureBackupScheduled, resolveBackupStore } from '../services/backup'
import { createPurgeCacheHandler } from '../services/cloudflare'
import { createWebhookHandler } from '../services/agent/webhook'
import { createMediaImportHandler } from '../services/agent/media'
import { createEmailHandler, resolveMailer } from '../services/email'
import { createMediaRenditionsHandler } from '../services/media'
import { createPublishHandler } from '../services/publish'
import { createFileReleaseWriter } from '../services/release'
import { demoMode } from '../services/demo-mode'
import { applyEvictRequest, evictIdle, openSandboxes, reopenSandboxes, runInSandbox, writeHeartbeat } from '../services/demo-sandbox'
import { ensureSandboxPlugins } from '../services/plugins/load'
import { runJobsOnce, type JobHandlers } from '../services/jobs'
import type { SiteRuntime } from '../services/site-runtime'
import { mediaDir, siteRoot, tryDefaultRuntime, useServiceCtx } from '../utils/state'

const skipped = (what: string) => ({ run: () => ({ skipped: `${what} is not built yet` }) })

function buildHandlers(runtime?: SiteRuntime): JobHandlers {
  const root = runtime?.paths.root ?? siteRoot()
  const media = runtime ? () => runtime.paths.media : mediaDir
  return {
  publish: createPublishHandler(createFileReleaseWriter(root)),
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
  backup: createBackupHandler({ mediaDir: media, getStore: resolveBackupStore }),
  bin_cleanup: skipped('Bin clean-up'),
  }
}

export default defineNitroPlugin((nitro) => {
  if (process.env.SITEBUILDER_WORKER === '0' || import.meta.prerender) return
  if (demoMode()) {
    let busy = false
    const timer = setInterval(async () => {
      if (busy) return
      busy = true
      try {
        writeHeartbeat()
        applyEvictRequest()
        evictIdle()
        reopenSandboxes()
        for (const sandbox of openSandboxes()) {
          await ensureSandboxPlugins(sandbox)
          await runInSandbox(sandbox, async () => {
            const handlers = buildHandlers()
            const ctx = useServiceCtx()
            while (await runJobsOnce(ctx, handlers)) {}
          })
        }
      } catch (error) {
        if (!(error instanceof Error && error.message.includes('not been set up'))) console.error(JSON.stringify({ level: 'error', msg: 'worker', error: String(error) }))
      } finally {
        busy = false
      }
    }, 1000)
    nitro.hooks.hook('close', () => clearInterval(timer))
    return
  }
  // Built on the first tick, after the database plugin has opened the database (plugins are not awaited).
  let handlers: JobHandlers | null = null
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const runtime = tryDefaultRuntime()
      if (!runtime) throw new Error('This builder has not been set up yet.')
      const ctx = runtime.ctx()
      handlers ??= buildHandlers(runtime)
      ensureBackupScheduled(ctx)
      while (await runJobsOnce(ctx, handlers)) {}
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('not been set up'))) console.error(JSON.stringify({ level: 'error', msg: 'worker', error: String(error) }))
    } finally {
      busy = false
    }
  }, 1000)
  nitro.hooks.hook('close', () => clearInterval(timer))
})
