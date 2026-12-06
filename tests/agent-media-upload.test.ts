// Agent photo upload (files in the call, many at once), focal points, and the compact list_components.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditEvents, media } from '../server/db/schema'
import { MAX_PENDING_IMPORTS, UPLOAD_CALL_MAX_BYTES } from '../server/services/agent/media'
import { callOperation } from '../server/services/agent/operations'
import { code, world, type World } from './agent-helpers'

const REASON = 'The owner sent these photos for the site.'
const call = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any
const png = (r: number, width = 200, height = 100) => sharp({ create: { width, height, channels: 3, background: { r, g: 120, b: 40 } } }).png().toBuffer()

let previousDir: string | undefined
beforeAll(() => {
  previousDir = process.env.SITEBUILDER_MEDIA_DIR
  process.env.SITEBUILDER_MEDIA_DIR = mkdtempSync(join(tmpdir(), 'sb-agent-upload-'))
})
afterAll(() => {
  if (previousDir === undefined) delete process.env.SITEBUILDER_MEDIA_DIR
  else process.env.SITEBUILDER_MEDIA_DIR = previousDir
})

describe('upload_media', () => {
  it('uploads more than ten photos in one call, with alt text and focal points, and audits each', async () => {
    const w = await world([])
    const files = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => ({ filename: `photo-${i}.png`, data_base64: (await png(i * 15)).toString('base64'), alt: `Sample photo number ${i}.`, ...(i === 0 ? { focal: { x: 25, y: 30 } } : {}) })),
    )
    const r = await call(w, 'upload_media', { files, reason: REASON })
    expect(r).toMatchObject({ uploaded: 12, failed: 0 })
    expect(r.results[0].media).toMatchObject({ filename: 'photo-0.png', alt: 'Sample photo number 0.', kind: 'image', focal: { x: 25, y: 30 } })
    const row = w.ctx.db.select().from(media).all().find((m) => m.id === r.results[0].media.media_id)!
    expect([row.focalX, row.focalY]).toEqual([50, 30])
    expect(r.results[1].media.focal).toBeNull()
    expect(w.ctx.db.select().from(auditEvents).all().filter((e) => e.action === 'agent.media.uploaded')).toHaveLength(12)
    expect(call(w, 'list_changes', {}).changes).toHaveLength(0)
  })

  it('needs alt text or decorative, and valid base64, and uploads nothing otherwise', async () => {
    const w = await world([])
    const before = w.ctx.db.select().from(media).all().length
    const good = { filename: 'a.png', data_base64: (await png(10)).toString('base64'), alt: 'A plain orange square.' }
    expect(await code(() => call(w, 'upload_media', { files: [good, { filename: 'b.png', data_base64: good.data_base64 }], reason: REASON }))).toBe('validation_failed')
    expect(await code(() => call(w, 'upload_media', { files: [{ ...good, data_base64: 'not base64!!' }], reason: REASON }))).toBe('validation_failed')
    expect(w.ctx.db.select().from(media).all()).toHaveLength(before)
  })

  it('refuses a call over the size limit', async () => {
    const w = await world([])
    const big = Buffer.alloc(UPLOAD_CALL_MAX_BYTES + 10, 1).toString('base64')
    expect(await code(() => call(w, 'upload_media', { files: [{ filename: 'big.png', data_base64: big, decorative: true }], reason: REASON }))).toBe('validation_failed')
  })

  it('uploads a PDF without alt text and keeps a photo shape for a photo', async () => {
    const w = await world([])
    const pdf = Buffer.from('%PDF-1.4\n').toString('base64')
    const r = await call(w, 'upload_media', {
      files: [
        { filename: 'form.pdf', data_base64: pdf },
        { filename: 'ok.png', data_base64: (await png(12)).toString('base64'), alt: 'An orange square.' },
      ],
      reason: REASON,
    })
    expect(r).toMatchObject({ uploaded: 2, failed: 0 })
    expect(r.results[0].media.kind).toBe('document')
    expect(r.results[0].media.use_in_props).toEqual({ href: `/media/${r.results[0].media.media_id}.pdf` })
    expect(r.results[1].media.use_in_props).toEqual({ media: r.results[1].media.media_id, alt: 'An orange square.' })
  })

  it('reports a file that is not a photo on its own and keeps the rest', async () => {
    const w = await world([])
    const r = await call(w, 'upload_media', {
      files: [
        { filename: 'ok.png', data_base64: (await png(90)).toString('base64'), alt: 'An orange square.' },
        { filename: 'notes.png', data_base64: Buffer.from('just some text, not an image').toString('base64'), alt: 'Nothing.' },
      ],
      reason: REASON,
    })
    expect(r).toMatchObject({ uploaded: 1, failed: 1 })
    expect(r.results[1]).toMatchObject({ filename: 'notes.png', status: 'failed' })
  })

  it('allows many imports by address waiting at once', () => {
    expect(MAX_PENDING_IMPORTS).toBeGreaterThan(10)
  })
})

describe('set_media_focal_point', () => {
  it('sets and clears the focal point in percent', async () => {
    const w = await world([])
    const up = await call(w, 'upload_media', { files: [{ filename: 'f.png', data_base64: (await png(40, 400, 200)).toString('base64'), alt: 'An orange band.' }], reason: REASON })
    const id = up.results[0].media.media_id
    const set = call(w, 'set_media_focal_point', { media_id: id, focal: { x: 50, y: 20 }, reason: 'Keep the top in view.' })
    expect(set.media.focal).toEqual({ x: 50, y: 20 })
    const row = w.ctx.db.select().from(media).all().find((m) => m.id === id)!
    expect([row.focalX, row.focalY]).toEqual([200, 40])
    expect(call(w, 'set_media_focal_point', { media_id: id, focal: null, reason: 'Back to the centre.' }).media.focal).toBeNull()
    expect(await code(() => call(w, 'set_media_focal_point', { media_id: id, focal: { x: 120, y: 0 }, reason: 'x' }))).toBe('validation_failed')
    expect(w.ctx.db.select().from(auditEvents).all().filter((e) => e.action === 'agent.media.focal_set')).toHaveLength(2)
  })
})

describe('list_components detail', () => {
  it('summary is a small fraction of the full list, and types narrows either', async () => {
    const w = await world([])
    const full = call(w, 'list_components', {})
    const summary = call(w, 'list_components', { detail: 'summary' })
    expect(summary.components).toHaveLength(full.components.length)
    expect(JSON.stringify(summary).length).toBeLessThan(JSON.stringify(full).length / 5)
    const hero = summary.components.find((c: any) => c.type === 'Hero')
    expect(hero.fields).toContain('heading*')
    expect(hero.props_schema).toBeUndefined()
    const some = call(w, 'list_components', { types: ['Hero', 'FAQ'] })
    expect(some.components.map((c: any) => c.type).sort()).toEqual(['FAQ', 'Hero'])
    expect(some.components[0].props_schema).toBeTruthy()
    expect(call(w, 'list_components', { types: 'Hero,FAQ', detail: 'summary' }).components).toHaveLength(2)
    expect(await code(() => call(w, 'list_components', { types: ['NotAThing'] }))).toBe('validation_failed')
  })
})
