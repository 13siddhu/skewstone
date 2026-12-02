// Gap list G9: a fresh install starts with a draft home page, no stray "About us", and no sample donation form.
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDb } from '../server/db/client'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { embeds, pages } from '../server/db/schema'

function seed(dbPath: string, extra: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed.ts'], { env: { ...process.env, SITEBUILDER_DB_PATH: dbPath, SEED_ADMIN_PASSWORD: 'test-only-password-1', SEED_SAMPLE_PAGES: '', ...extra }, encoding: 'utf8' })
  expect(r.status, r.stderr).toBe(0)
}

describe('seed on a fresh install', () => {
  it('makes a draft Home page at / and nothing else, and is safe to run twice', () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sb-seed-')), 'sb.db')
    seed(dbPath)
    seed(dbPath)
    const { db, sqlite } = openDb(dbPath, loadMigrationsFromDir())
    const rows = db.select().from(pages).all()
    expect(rows.map((p) => [p.slug, p.template, p.publishedVersionId])).toEqual([['', 'home', null]])
    expect(db.select().from(embeds).all()).toHaveLength(0)
    sqlite.close()
  })

  it('adds the sample form and page only when samples are asked for', () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), 'sb-seed-')), 'sb.db')
    seed(dbPath, { SEED_SAMPLE_PAGES: '1' })
    const { db, sqlite } = openDb(dbPath, loadMigrationsFromDir())
    expect(db.select().from(embeds).all().map((e) => e.name)).toEqual(['Example donation form'])
    expect(db.select().from(pages).all().map((p) => p.slug).sort()).toEqual(['', 'winter-appeal'])
    sqlite.close()
  })
})
