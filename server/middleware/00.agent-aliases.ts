// Contract step: refuse the un-prefixed agent URLs on a multisite install (see services/multisite/aliases.ts).
import { defineEventHandler, setResponseStatus } from 'h3'
import { unprefixedAgentRefusal } from '../services/multisite/aliases'
import { useMultisite } from '../services/multisite/state'

export default defineEventHandler((event) => {
  if (!event.path.startsWith('/agent/')) return
  const ms = useMultisite()
  if (!ms) return
  const legacy = ms.install.prepare('SELECT slug FROM sites WHERE id = ?').get(ms.legacySiteId) as { slug: string } | undefined
  const refusal = unprefixedAgentRefusal(event.path, { multisite: true, siteRouted: !!event.context.siteRoute, legacySlug: legacy?.slug ?? null })
  if (!refusal) return
  setResponseStatus(event, refusal.status)
  return refusal.body
})
