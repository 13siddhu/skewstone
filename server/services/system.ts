// System status for operators: version, disk, database, last publish, last backup, job queue.
// See docs/16-operations.md#monitoring.
import { maybeInstallOf } from './install-db'
import { statfsSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { and, desc, eq, sql } from 'drizzle-orm'
import { jobs, releases } from '../db/schema'
import type { ServiceCtx } from './context'

/** The database file and data directory of the site this request is for (not always site #1's). */
export function systemPaths(ctx: Pick<ServiceCtx, 'paths'>, fallbackDb: () => string): { dbPath: string; dataDir: string } {
  const db = ctx.paths?.db ?? fallbackDb()
  return { dbPath: db, dataDir: db === ':memory:' ? '.' : dirname(db) }
}

export interface SystemPaths {
  version: string
  dbPath: string
  dataDir: string
}

function disk(dir: string) {
  try {
    const s = statfsSync(dir)
    const total = s.blocks * s.bsize
    const free = s.bavail * s.bsize
    return { totalBytes: total, freeBytes: free, usedPercent: total ? Math.round(((total - free) / total) * 100) : null }
  } catch {
    return null
  }
}

function fileSize(path: string): number | null {
  try {
    return statSync(path).size + (statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0)
  } catch {
    return null
  }
}

export function systemStatus(ctx: ServiceCtx, paths: SystemPaths) {
  const queue = ctx.db
    .select({ lane: jobs.lane, state: jobs.state, n: sql<number>`count(*)` })
    .from(jobs)
    .where(eq(jobs.siteId, ctx.siteId))
    .groupBy(jobs.lane, jobs.state)
    .all()
  const oldestQueued = ctx.db.select({ runAt: jobs.runAt }).from(jobs).where(and(eq(jobs.siteId, ctx.siteId), eq(jobs.state, 'queued'))).orderBy(jobs.runAt).get()
  const failed = ctx.db
    .select({ id: jobs.id, kind: jobs.kind, lastError: jobs.lastError, finishedAt: jobs.finishedAt })
    .from(jobs)
    .where(and(eq(jobs.siteId, ctx.siteId), eq(jobs.state, 'failed')))
    .orderBy(desc(jobs.finishedAt))
    .limit(5)
    .all()
  const lastRelease = ctx.db.select({ id: releases.id, kind: releases.kind, state: releases.state, createdAt: releases.createdAt, finishedAt: releases.finishedAt }).from(releases).where(eq(releases.siteId, ctx.siteId)).orderBy(desc(releases.createdAt)).get()
  // Backups are install-wide (ADR 0028): the last recorded run, ok, failed or skipped.
  const install = maybeInstallOf(ctx)
  const lastBackup = install ? ((install.prepare('SELECT finished_at AS finishedAt, state, reason FROM backup_runs ORDER BY started_at DESC LIMIT 1').get() as { finishedAt: string | null; state: string; reason: string | null } | undefined) ?? null) : null
  const memory = process.memoryUsage()
  return {
    version: paths.version,
    node: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    memoryRssBytes: memory.rss,
    disk: disk(paths.dataDir),
    databaseBytes: paths.dbPath === ':memory:' ? null : fileSize(paths.dbPath),
    databasePath: paths.dbPath === ':memory:' ? null : paths.dbPath,
    lastRelease: lastRelease ?? null,
    lastBackup: lastBackup ?? null,
    jobs: { counts: queue, oldestQueuedAt: oldestQueued?.runAt ?? null, recentFailures: failed },
  }
}
