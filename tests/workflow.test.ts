import { describe, expect, it } from 'vitest'
import { AppError } from '../server/services/errors'
import { createPublishHandler, currentRelease, rollbackSite, unpublishPage } from '../server/services/publish'
import { applyPageOps, createPage, getPage } from '../server/services/pages'
import { publishPageNow } from '../server/services/publish-now'
import { runJobsOnce } from '../server/services/jobs'
import { setup, IMG, EMB } from './helpers'
import { auditEvents, jobs, notifications, reviews } from '../server/db/schema'
import { eq } from 'drizzle-orm'

async function expectErr(fn: () => unknown, code: string) {
  try {
    await fn()
  } catch (e) {
    expect(e).toBeInstanceOf(AppError)
    expect((e as AppError).code).toBe(code)
    return e as AppError
  }
  throw new Error(`expected ${code}`)
}

const handlers = { publish: createPublishHandler(), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }

function campaign(s: ReturnType<typeof setup>) {
  const { page } = createPage(s.ctx, s.editor, { title: 'Winter appeal', template: 'campaign' })
  const r = applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'add_block', block: { type: 'Hero', props: { heading: 'Keep them warm', image: IMG } } }])
  return { page, revision: r.revision, heroId: r.doc.blocks[0]!.id }
}

// Since 2 Dec 2026 there is no submit/approve step: whoever can publish presses Publish, and the page goes live through
// the publish job. The approval tests that lived here (pinning, withdraw on edit, self-approval, send back, review
// lists) were removed with the workflow.
describe('publish', () => {
  it('blocks publishing until required sections and alt text are there', async () => {
    const s = setup()
    const { page, revision, heroId } = campaign(s)
    const e = await expectErr(() => publishPageNow(s.ctx, s.editor, page.id), 'validation_failed')
    expect(e.fields?.map((f) => f.message).join(' ')).toMatch(/needs a "DonationEmbed"/)
    applyPageOps(s.ctx, s.editor, page.id, revision, [
      { op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } },
      { op: 'update_props', blockId: heroId, props: { image: { media: IMG.media } } },
    ])
    const e2 = await expectErr(() => publishPageNow(s.ctx, s.editor, page.id), 'validation_failed')
    expect(e2.fields?.[0]?.message).toMatch(/alt text/)
  })

  it('publishes through the job, records a release, and notifies, with nobody approving', async () => {
    const s = setup()
    const { page, revision } = campaign(s)
    applyPageOps(s.ctx, s.editor, page.id, revision, [{ op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } }])
    const sub = publishPageNow(s.ctx, s.publisher, page.id)
    expect(sub.summary).toMatch(/Added hero/)
    while (await runJobsOnce(s.ctx, handlers)) {}
    const job = s.ctx.db.select().from(jobs).where(eq(jobs.id, sub.jobId)).get()!
    expect(job.state).toBe('done')
    const p = getPage(s.ctx, page.id).page
    expect(p.workflowState).toBe('published')
    expect(p.publishedVersionId).toBe(sub.versionId)
    expect(currentRelease(s.ctx)?.manifest.pages[page.id]).toMatchObject({ versionId: sub.versionId, path: '/winter-appeal' })
    const kinds = s.ctx.db.select().from(notifications).all().map((n) => n.kind)
    expect(kinds).not.toContain('review_requested')
    expect(kinds).toContain('published')
    expect(s.ctx.db.select().from(reviews).all().filter((r) => r.state === 'pending')).toHaveLength(0)
    // Further edits make a new draft while the live page stays the same.
    applyPageOps(s.ctx, s.editor, page.id, getPage(s.ctx, page.id).revision, [{ op: 'set_meta', title: 'Winter appeal 2026' }])
    const after = getPage(s.ctx, page.id).page
    expect(after.workflowState).toBe('published')
    expect(after.draftVersionId).not.toBe(after.publishedVersionId)
  })

  it('site rollback resets database pointers to the release manifest, admin only, logged', async () => {
    const s = setup()
    const publish = async (pageId: string) => {
      const sub = publishPageNow(s.ctx, s.approver, pageId)
      while (await runJobsOnce(s.ctx, handlers)) {}
      return sub.versionId
    }
    const a = createPage(s.ctx, s.editor, { title: 'A', template: 'standard' }).page
    applyPageOps(s.ctx, s.editor, a.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'v1' } } }])
    const a1 = await publish(a.id)
    const release1 = currentRelease(s.ctx)!
    applyPageOps(s.ctx, s.editor, a.id, getPage(s.ctx, a.id).revision, [{ op: 'set_meta', title: 'A two' }])
    await publish(a.id)
    const b = createPage(s.ctx, s.editor, { title: 'B', template: 'standard' }).page
    applyPageOps(s.ctx, s.editor, b.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'b' } } }])
    await publish(b.id)

    await expectErr(() => rollbackSite(s.ctx, s.approver, release1.id, 'oops'), 'forbidden')
    await expectErr(() => rollbackSite(s.ctx, s.admin, release1.id, ''), 'validation_failed')
    await rollbackSite(s.ctx, s.admin, release1.id, 'Bad change on A')
    expect(getPage(s.ctx, a.id).page.publishedVersionId).toBe(a1)
    expect(getPage(s.ctx, b.id).page.publishedVersionId).toBeNull()
    expect(getPage(s.ctx, b.id).page.workflowState).toBe('unpublished')
    expect(currentRelease(s.ctx)?.kind).toBe('rollback')
    expect(s.ctx.db.select().from(auditEvents).all().some((e) => e.action === 'site.rolled_back')).toBe(true)
  })

  it('unpublish takes a page offline through the publish queue and can leave a redirect', async () => {
    const s = setup()
    const a = createPage(s.ctx, s.editor, { title: 'Old', template: 'standard' }).page
    applyPageOps(s.ctx, s.editor, a.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'x' } } }])
    publishPageNow(s.ctx, s.approver, a.id)
    while (await runJobsOnce(s.ctx, handlers)) {}
    // A publisher has full domain over pages (2 Dec 2026), so taking one offline is theirs too.
    unpublishPage(s.ctx, s.publisher, a.id, '/')
    while (await runJobsOnce(s.ctx, handlers)) {}
    const p = getPage(s.ctx, a.id).page
    expect(p.workflowState).toBe('unpublished')
    expect(currentRelease(s.ctx)?.manifest.pages[a.id]).toBeUndefined()
  })

  it('a failed publish puts the page back where it rests and marks the publish failed', async () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'P', template: 'standard' })
    applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'x' } } }])
    const sub = publishPageNow(s.ctx, s.approver, page.id)
    const broken = { ...handlers, publish: createPublishHandler({ writeRelease: () => { throw new Error('disk full') }, switchCurrent: () => {} }) }
    for (let i = 0; i < 4; i++) {
      await runJobsOnce(s.ctx, broken, ['publish'])
      s.clock.advance(11 * 60_000)
    }
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('draft')
    expect(s.ctx.db.select().from(reviews).where(eq(reviews.id, sub.reviewId)).get()!.state).toBe('failed')
  })
})
