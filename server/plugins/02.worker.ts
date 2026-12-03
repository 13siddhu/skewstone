// The job worker loop, inside the builder process (ADR 0009). Off with SITEBUILDER_WORKER=0.
import { ensureBackupScheduled } from '../services/backup'
import { applyEvictRequest, evictIdle, openSandboxes, reopenSandboxes, runInSandbox, writeHeartbeat } from '../services/demo-sandbox'
import { demoMode } from '../services/demo-mode'
import { ensureSandboxPlugins } from '../services/plugins/load'
import { runJobsOnce, type JobHandlers } from '../services/jobs'
import { useMultisite } from '../services/multisite/state'
import { buildHandlers, drainOtherSites } from '../services/worker-handlers'
import { tryDefaultRuntime, useServiceCtx } from '../utils/state'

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
  const siteHandlers = new Map<string, JobHandlers>()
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
      // Multisite stage 6: drain every other active site too. One site's failure never stops the others.
      const ms = useMultisite()
      if (ms) await drainOtherSites(ms, siteHandlers)
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('not been set up'))) console.error(JSON.stringify({ level: 'error', msg: 'worker', error: String(error) }))
    } finally {
      busy = false
    }
  }, 1000)
  nitro.hooks.hook('close', () => clearInterval(timer))
})

