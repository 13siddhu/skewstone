// The job worker loop, inside the builder process (ADR 0009). Off with SITEBUILDER_WORKER=0.
import { ensureBackupScheduled } from '../services/backup'
import { applyEvictRequest, evictIdle, openSandboxes, reopenSandboxes, runInSandbox, writeHeartbeat } from '../services/demo-sandbox'
import { demoMode } from '../services/demo-mode'
import { ensureSandboxPlugins } from '../services/plugins/load'
import { ensureSandboxMultisite } from '../services/demo-multisite'
import { runJobsOnce, type JobHandlers } from '../services/jobs'
import { useMultisite } from '../services/multisite/state'
import { buildHandlers, drainOtherSites } from '../services/worker-handlers'
import { tryDefaultRuntime, useServiceCtx } from '../utils/state'

export default defineNitroPlugin((nitro) => {
  if (process.env.SITEBUILDER_WORKER === '0' || import.meta.prerender) return
  if (demoMode()) {
    // Job handlers per sandbox site, dropped with the sandbox (ids are random, so a stale entry is never reused).
    const perSandbox = new Map<string, Map<string, JobHandlers>>()
    const sandboxHandlers = (id: string) => {
      let m = perSandbox.get(id)
      if (!m) perSandbox.set(id, (m = new Map()))
      return m
    }
    let busy = false
    const timer = setInterval(async () => {
      if (busy) return
      busy = true
      try {
        writeHeartbeat()
        applyEvictRequest()
        evictIdle()
        reopenSandboxes()
        const live = new Set(openSandboxes().map((s) => s.id))
        for (const id of perSandbox.keys()) if (!live.has(id)) perSandbox.delete(id)
        for (const sandbox of openSandboxes()) {
          await ensureSandboxPlugins(sandbox)
          await runInSandbox(sandbox, async () => {
            const handlers = buildHandlers()
            const ctx = useServiceCtx()
            while (await runJobsOnce(ctx, handlers)) {}
            // A whole-install sandbox (stage 8): drain its other sites too. Backups are off on the demo.
            const ms = ensureSandboxMultisite(sandbox)
            if (ms) await drainOtherSites(ms, sandboxHandlers(sandbox.id))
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
      // One install-wide backup a day, queued on site #1 (ADR 0028).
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

