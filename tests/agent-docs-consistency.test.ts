// Gap list G5/G9: tools accept what their docs promise, and the docs say what the tools do.
import { describe, expect, it } from 'vitest'
import { auditEvents } from '../server/db/schema'
import { callOperation } from '../server/services/agent/operations'
import { toolList } from '../server/services/agent/mcp'
import { PUBLISH_ALL, drain, world, type World } from './agent-helpers'

const call = (w: World, name: string, input: Record<string, unknown>) => callOperation(w.ctx, w.agent, name, input) as any
const REASON = 'The owner asked for this.'

describe('publish_change and discard_change take a reason like every other write tool', () => {
  it('publishes with a reason (used as the note when there is none)', async () => {
    const w = await world(PUBLISH_ALL)
    const edit = await call(w, 'edit_text', { path: '/events', find: 'Events', replace: 'Our events', reason: REASON })
    const id = edit.change.id
    const pub = await call(w, 'publish_change', { change_id: id, reason: 'The owner said make it live.' })
    expect(pub.change.status).not.toBe('open')
    await drain(w)
  })

  it('discards with a reason and records it', async () => {
    const w = await world(PUBLISH_ALL)
    const edit = await call(w, 'edit_text', { path: '/events', find: 'Events', replace: 'Our events', reason: REASON })
    const r = await call(w, 'discard_change', { change_id: edit.change.id, reason: 'The owner changed their mind.' })
    expect(r.result.discarded).toBe(true)
    const row = w.ctx.db.select().from(auditEvents).all().find((e) => e.action === 'agent.change.discard_reason')
    expect((row?.details as any)?.reason).toBe('The owner changed their mind.')
  })
})

describe('home page by slug ""', () => {
  it('create_page with slug "" makes the page at /', async () => {
    const w = await world(PUBLISH_ALL)
    const r = await call(w, 'create_page', { title: 'Home', page_type: 'standard', slug: '', reason: REASON })
    expect(JSON.stringify(r)).toContain('"path":"/"')
  })

  it('the docs say so, and no longer say site-wide CSS has no agent tool', () => {
    const text = JSON.stringify(toolList())
    expect(text).toContain('makes the home page (/)')
    expect(text).not.toContain('Site-wide CSS has no agent tool')
  })
})
