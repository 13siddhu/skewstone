// Multisite: rewrite edge/sites.conf at start and every 10 seconds when install.db changed it (services/multisite/edge-sync.ts).
// The sites API also syncs straight after creating a site. Cheap: the file is only written when its text changes.
import { syncEdgeConfig } from '../services/multisite/edge-sync'
import { useMultisite } from '../services/multisite/state'

export default defineNitroPlugin((nitro) => {
  if (import.meta.prerender) return
  const ms = useMultisite()
  if (!ms) return
  syncEdgeConfig(ms)
  const timer = setInterval(() => {
    const now = useMultisite()
    if (now) syncEdgeConfig(now)
  }, 10_000)
  timer.unref?.()
  nitro.hooks.hook('close', () => clearInterval(timer))
})
