// What every service function needs. Services are synchronous (better-sqlite3).
import type { Db } from '../db/client'
import type { BlockRegistry } from '../../shared/blocks/registry'
import type { Actor } from '../../shared/roles'

export interface ServiceCtx {
  db: Db
  siteId: string
  registry: BlockRegistry
  now: () => Date
  /** The site's database, media and release paths, when a SiteRuntime built this context. */
  paths?: import('./multisite/site-paths').SitePaths
  /** Optional folder for generated preview images (and tests). */
  filesDir?: string
  /** Tests inject a mock provider. Production resolves one from settings and the encrypted key. */
  aiProvider?: import('./ai-provider').ModelProvider
}

/** A person, optionally acting through an AI session they own. */
export interface ActingAs extends Actor {
  aiSessionId?: string
  /** Set when the person's token is being used by an outside agent (ADR 0018). */
  agent?: { tokenId: string; tokenName: string }
}

export function iso(ctx: ServiceCtx): string {
  return ctx.now().toISOString()
}

/** How a change reached the core: a person in the UI or API (`human`), the AI assistant (`ai`), or an agent token (`token`). Recorded on every publish. */
export type Via = 'human' | 'ai' | 'token'

export function viaOf(actor: ActingAs): Via {
  return actor.agent ? 'token' : actor.aiSessionId ? 'ai' : 'human'
}

export function actorKey(actor: ActingAs): string {
  if (actor.agent) return `agent:${actor.agent.tokenId}`
  return actor.aiSessionId ? `ai:${actor.aiSessionId}` : `user:${actor.id}`
}

const depth = new WeakMap<object, number>()

/** Run fn in a transaction, or inside the current one if already in a transaction. */
export function inTx<T>(ctx: ServiceCtx, fn: () => T): T {
  const d = depth.get(ctx.db) ?? 0
  depth.set(ctx.db, d + 1)
  try {
    return d > 0 ? fn() : ctx.db.transaction(() => fn())
  } finally {
    depth.set(ctx.db, d)
  }
}
