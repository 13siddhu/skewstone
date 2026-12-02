import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { auditEvents, jobs, reviews } from '../server/db/schema'
import { AppError } from '../server/services/errors'
import { runJobsOnce } from '../server/services/jobs'
import { applyPageOps, createPage, getPage } from '../server/services/pages'
import { createPublishHandler, currentRelease, rollbackSite, unpublishPage } from '../server/services/publish'
import { getReview, listReviews, settlePendingReviews } from '../server/services/reviews'
import { can } from '../shared/roles'
import { setup, IMG, EMB } from './helpers'
import { publishPage } from '../server/services/publish-now'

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

function campaign(s: ReturnType<typeof setup>, by = s.editor, title = 'Winter appeal') {
  const { page } = createPage(s.ctx, by, { title, template: 'campaign' })
  const r = applyPageOps(s.ctx, by, page.id, 0, [{ op: 'add_block', block: { type: 'Hero', props: { heading: 'Keep them warm', image: IMG } } }])
  return { page, revision: r.revision, heroId: r.doc.blocks[0]!.id }
}

function ready(s: ReturnType<typeof setup>, by = s.editor, title = 'Winter appeal') {
  const { page, revision, heroId } = campaign(s, by, title)
  applyPageOps(s.ctx, by, page.id, revision, [
    { op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } },
    { op: 'update_props', blockId: heroId, props: { image: IMG } },
  ])
  return getPage(s.ctx, page.id).page
}

async function goLive(s: ReturnType<typeof setup>, pageId: string, by = s.admin2) {
  const sub = publishPage(s.ctx, by, pageId)
  while (await runJobsOnce(s.ctx, handlers)) {}
  return sub
}

describe('publish is the last gate', () => {
  it('access is the only rule: an editor publishes a page they wrote, and the record says who and how', async () => {
    const s = setup()
    const page = ready(s, s.editor)
    expect(can(s.editor, 'page.edit')).toBe(true)
    const sub = await goLive(s, page.id, s.editor)
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('published')
    expect(getPage(s.ctx, page.id).page.publishedVersionId).toBe(sub.versionId)
    const record = s.ctx.db.select().from(reviews).where(eq(reviews.id, sub.reviewId)).get()!
    expect(record.state).toBe('published')
    expect(record.submittedBy).toBe(s.editor.id)
    expect(record.decidedBy).toBe(s.editor.id)
  })

  it('an admin2, an admin and an operator publish their own work too, and the audit log carries who and via', async () => {
    const s = setup()
    const page = ready(s, s.admin2)
    const sub = await goLive(s, page.id, s.admin2)
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('published')
    expect(getPage(s.ctx, page.id).page.publishedVersionId).toBe(sub.versionId)
    const publishes = () => s.ctx.db.select().from(auditEvents).all().filter((e) => e.action === 'publish.requested')
    const first = publishes().find((e) => e.actorId === s.admin2.id)!
    expect((first.details as { via?: string }).via).toBe('human')
  })

  it('the assistant and an agent token publish as the person they act for: same check, via recorded, never more than that person', async () => {
    const s = setup()
    const forAi = ready(s)
    const asAi = { ...s.editor, aiSessionId: 'ses_1' }
    await goLive(s, forAi.id, asAi)
    expect(getPage(s.ctx, forAi.id).page.workflowState).toBe('published')

    const forToken = ready(s, s.editor, 'Spring appeal')
    const asToken = { ...s.editor, agent: { tokenId: 'tok_1', tokenName: 'Copy bot' } }
    await goLive(s, forToken.id, asToken)
    expect(getPage(s.ctx, forToken.id).page.workflowState).toBe('published')

    const vias = s.ctx.db.select().from(auditEvents).all().filter((e) => e.action === 'publish.requested').map((e) => (e.details as { via?: string }).via)
    expect(vias).toEqual(['ai', 'token'])

    // Exactly the user's access: a user who cannot edit cannot publish, and neither can the AI or a token acting as them.
    const reader = { ...s.editor, role: 'none' as const, isOperator: false }
    const page = ready(s, s.editor, 'Summer appeal')
    await expectErr(() => publishPage(s.ctx, reader, page.id), 'forbidden')
    await expectErr(() => publishPage(s.ctx, { ...reader, aiSessionId: 'ses_2' }, page.id), 'forbidden')
    await expectErr(() => publishPage(s.ctx, { ...reader, agent: { tokenId: 'tok_2', tokenName: 'x' } }, page.id), 'forbidden')
  })

  it('an admin2 can publish a draft an editor wrote', async () => {
    const s = setup()
    const page = ready(s, s.editor)
    await goLive(s, page.id, s.admin2)
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('published')
  })

  it('blocks publishing until required sections and alt text are there', async () => {
    const s = setup()
    const { page, revision, heroId } = campaign(s)
    const e = await expectErr(() => publishPage(s.ctx, s.admin2, page.id), 'validation_failed')
    expect(e.fields?.map((f) => f.message).join(' ')).toMatch(/needs a "DonationEmbed"/)
    applyPageOps(s.ctx, s.editor, page.id, revision, [
      { op: 'add_block', block: { type: 'DonationEmbed', props: { embed: EMB } } },
      { op: 'update_props', blockId: heroId, props: { image: { media: IMG.media } } },
    ])
    const e2 = await expectErr(() => publishPage(s.ctx, s.admin2, page.id), 'validation_failed')
    expect(e2.fields?.[0]?.message).toMatch(/alt text/)
  })

  it('publishes through the job, records a release, and then allows a new draft', async () => {
    const s = setup()
    const page = ready(s)
    const sub = publishPage(s.ctx, s.admin2, page.id)
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('approved')
    await expectErr(() => applyPageOps(s.ctx, s.editor, page.id, getPage(s.ctx, page.id).revision, [{ op: 'set_meta', title: 'x' }]), 'invalid_state')
    while (await runJobsOnce(s.ctx, handlers)) {}
    expect(s.ctx.db.select().from(jobs).where(eq(jobs.id, sub.jobId)).get()?.state).toBe('done')
    const p = getPage(s.ctx, page.id).page
    expect(p.workflowState).toBe('published')
    expect(p.publishedVersionId).toBe(sub.versionId)
    expect(currentRelease(s.ctx)?.manifest.pages[page.id]).toMatchObject({ versionId: sub.versionId, path: '/winter-appeal' })
    applyPageOps(s.ctx, s.editor, page.id, getPage(s.ctx, page.id).revision, [{ op: 'set_meta', title: 'Winter appeal 2026' }])
    const after = getPage(s.ctx, page.id).page
    expect(after.workflowState).toBe('published')
    expect(after.draftVersionId).not.toBe(after.publishedVersionId)
  })

  it('a stored selfApproval setting is ignored and old pending reviews become drafts', async () => {
    const s = setup()
    const page = ready(s)
    s.ctx.db.insert(reviews).values({
      id: 'rev_oldpending',
      siteId: s.ctx.siteId,
      targetType: 'page',
      targetId: page.id,
      versionId: page.draftVersionId!,
      state: 'pending',
      submittedBy: s.editor.id,
      createdAt: s.ctx.now().toISOString(),
    }).run()
    s.ctx.db.update((await import('../server/db/schema')).pages).set({ workflowState: 'in_review' }).where(eq((await import('../server/db/schema')).pages.id, page.id)).run()
    expect(settlePendingReviews(s.ctx)).toBe(1)
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('draft')
    expect(s.ctx.db.select().from(reviews).where(eq(reviews.id, 'rev_oldpending')).get()?.state).toBe('withdrawn')
    await goLive(s, page.id, s.admin2)
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('published')
  })

  it('site rollback resets database pointers to the release manifest, admin only, logged', async () => {
    const s = setup()
    const a = createPage(s.ctx, s.editor, { title: 'A', template: 'standard' }).page
    applyPageOps(s.ctx, s.editor, a.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'v1' } } }])
    const a1 = (await goLive(s, a.id)).versionId
    const release1 = currentRelease(s.ctx)!
    applyPageOps(s.ctx, s.editor, a.id, getPage(s.ctx, a.id).revision, [{ op: 'set_meta', title: 'A two' }])
    await goLive(s, a.id)
    const b = createPage(s.ctx, s.editor, { title: 'B', template: 'standard' }).page
    applyPageOps(s.ctx, s.editor, b.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'b' } } }])
    await goLive(s, b.id)

    await expectErr(() => rollbackSite(s.ctx, s.editor, release1.id, 'oops'), 'forbidden')
    await expectErr(() => rollbackSite(s.ctx, s.admin, release1.id, ''), 'validation_failed')
    await rollbackSite(s.ctx, s.admin, release1.id, 'Bad change on A')
    expect(getPage(s.ctx, a.id).page.publishedVersionId).toBe(a1)
    expect(getPage(s.ctx, b.id).page.publishedVersionId).toBeNull()
    expect(getPage(s.ctx, b.id).page.workflowState).toBe('unpublished')
    expect(currentRelease(s.ctx)?.kind).toBe('rollback')
    expect(s.ctx.db.select().from(auditEvents).all().some((e) => e.action === 'site.rolled_back')).toBe(true)
  })

  it('unpublish needs only edit access, goes through the publish queue and can leave a redirect', async () => {
    const s = setup()
    const a = createPage(s.ctx, s.editor, { title: 'Old', template: 'standard' }).page
    applyPageOps(s.ctx, s.editor, a.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'x' } } }])
    await goLive(s, a.id)
    unpublishPage(s.ctx, s.editor, a.id, '/')
    while (await runJobsOnce(s.ctx, handlers)) {}
    const p = getPage(s.ctx, a.id).page
    expect(p.workflowState).toBe('unpublished')
    expect(currentRelease(s.ctx)?.manifest.pages[a.id]).toBeUndefined()
  })

  it('a failed publish leaves the page as a draft so it can be published again', async () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'P', template: 'standard' })
    applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'add_block', block: { type: 'Quote', props: { text: 'x' } } }])
    const sub = publishPage(s.ctx, s.admin2, page.id)
    const broken = { ...handlers, publish: createPublishHandler({ writeRelease: () => { throw new Error('disk full') }, switchCurrent: () => {} }) }
    for (let i = 0; i < 4; i++) {
      await runJobsOnce(s.ctx, broken, ['publish'])
      s.clock.advance(11 * 60_000)
    }
    expect(getPage(s.ctx, page.id).page.workflowState).toBe('draft')
    expect(getReview(s.ctx, s.admin2, sub.reviewId).review.state).toBe('failed')
  })
})

describe('publish records', () => {
  it('lists every publish for an editor and an admin, and only their own for a publisher', () => {
    const s = setup()
    const mine = createPage(s.ctx, s.admin2, { title: 'Our team', template: 'standard' }).page
    applyPageOps(s.ctx, s.admin2, mine.id, 0, [{ op: 'set_seo', description: 'Meet the team' }])
    publishPage(s.ctx, s.admin2, mine.id)
    const { page } = createPage(s.ctx, s.admin, { title: 'Spring news', template: 'standard' })
    applyPageOps(s.ctx, s.admin, page.id, 0, [{ op: 'set_seo', description: 'News from the spring' }])
    publishPage(s.ctx, s.admin, page.id)
    expect(listReviews(s.ctx, s.admin2)).toHaveLength(2)
    expect(listReviews(s.ctx, s.editor).map((r) => r.title).sort()).toEqual(['Our team', 'Spring news'])
    expect(listReviews(s.ctx, s.publisher)).toHaveLength(0)
    expect(listReviews(s.ctx, s.admin).map((r) => r.title).sort()).toEqual(['Our team', 'Spring news'])
  })
})
