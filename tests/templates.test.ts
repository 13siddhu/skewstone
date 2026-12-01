import { describe, expect, it } from 'vitest'
import { AppError } from '../server/services/errors'
import { runJobsOnce } from '../server/services/jobs'
import { createPage } from '../server/services/pages'
import { createPublishHandler, currentRelease, rollbackSite } from '../server/services/publish'
import { publishTemplate } from '../server/services/publish-now'
import { approveReview } from '../server/services/reviews'
import { createTemplateDraft, editTemplate, getTemplate, getTemplateRules, listTemplates, submitTemplate } from '../server/services/templates'
import { setup } from './helpers'

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    if (e instanceof AppError) return e.code
    throw e
  }
  return 'ok'
}

const handlers = { publish: createPublishHandler(), purge_cache: { run: () => ({}) }, send_email: { run: () => ({}) } }

describe('page types', () => {
  // Was "lets an admin edit and submit" (editor forbidden, an approver approved). Since 2 Dec 2026 editors and up edit
  // and publish page types themselves; publishers cannot.
  it('lets an editor edit and publish, and only applies published rules to new pages', async () => {
    const s = setup()
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero', 'DonationEmbed'])
    expect(code(() => editTemplate(s.ctx, s.publisher, listTemplates(s.ctx).find((t) => t.key === 'campaign')!.id, 0, getTemplate(s.ctx, listTemplates(s.ctx).find((t) => t.key === 'campaign')!.id).doc))).toBe('forbidden')

    const campaign = listTemplates(s.ctx).find((t) => t.key === 'campaign')!
    const current = getTemplate(s.ctx, campaign.id)
    const next = { ...current.doc, requiredBlocks: ['Hero'] }
    const saved = editTemplate(s.ctx, s.editor, campaign.id, current.revision, next)
    expect(saved.revision).toBe(1)
    expect(saved.doc.requiredBlocks).toEqual(['Hero'])
    // Draft changes must not affect pages until they are published.
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero', 'DonationEmbed'])

    expect(code(() => publishTemplate(s.ctx, s.publisher, campaign.id))).toBe('forbidden')
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero', 'DonationEmbed'])
    const pub = publishTemplate(s.ctx, s.editor, campaign.id, { note: 'Drop the donation form requirement' })
    expect(pub.jobId).toBeTruthy()
    await runJobsOnce(s.ctx, handlers)
    expect(getTemplate(s.ctx, campaign.id).template.workflowState).toBe('published')
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero'])
  })

  // Was: editors could not create one and an admin submitted it for an approver. Now an editor creates and publishes it;
  // a publisher cannot create one; nobody can use it until it is published.
  it('creates a draft type that nobody can use until it is published', async () => {
    const s = setup()
    expect(code(() => createTemplateDraft(s.ctx, s.publisher, { key: 'briefing', rules: { schemaVersion: 1, label: 'Briefing', allowedBlocks: ['RichText'], requiredBlocks: [], startingBlocks: [] } }))).toBe('forbidden')
    const created = createTemplateDraft(s.ctx, s.editor, { key: 'briefing', rules: { schemaVersion: 1, label: 'Briefing', allowedBlocks: ['RichText'], requiredBlocks: [], startingBlocks: [] } })
    expect(getTemplateRules(s.ctx, 'briefing')).toBeNull()
    expect(code(() => createPage(s.ctx, s.editor, { title: 'A briefing', template: 'briefing' }))).toBe('validation_failed')
    expect(getTemplate(s.ctx, created.id).template.workflowState).toBe('draft')
    publishTemplate(s.ctx, s.editor, created.id)
    await runJobsOnce(s.ctx, handlers)
    expect(getTemplateRules(s.ctx, 'briefing')?.label).toBe('Briefing')
    const page = createPage(s.ctx, s.editor, { title: 'A briefing', template: 'briefing' })
    expect(page.page.template).toBe('briefing')
    const listed = listTemplates(s.ctx).find((t) => t.key === 'briefing')
    expect(listed?.live).toBe(true)
    expect(getTemplate(s.ctx, created.id).template.workflowState).toBe('published')
  })

  it('stores page-type versions on the release and restores them on rollback', async () => {
    const s = setup()
    const campaign = listTemplates(s.ctx).find((t) => t.key === 'campaign')!
    const originalRequired = getTemplateRules(s.ctx, 'campaign')!.requiredBlocks
    const first = getTemplate(s.ctx, campaign.id)
    editTemplate(s.ctx, s.admin, campaign.id, first.revision, { ...first.doc, requiredBlocks: ['Hero'] })
    const sub = submitTemplate(s.ctx, s.admin, campaign.id)
    approveReview(s.ctx, s.approver, sub.reviewId, { versionId: sub.versionId })
    await runJobsOnce(s.ctx, handlers)
    const firstRelease = currentRelease(s.ctx)!
    expect(firstRelease.manifest.templates?.[campaign.id]).toBe(sub.versionId)
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero'])

    const second = getTemplate(s.ctx, campaign.id)
    editTemplate(s.ctx, s.admin, campaign.id, second.revision, { ...second.doc, requiredBlocks: ['Hero', 'DonationEmbed', 'RichText'] })
    const sub2 = submitTemplate(s.ctx, s.admin, campaign.id)
    approveReview(s.ctx, s.approver, sub2.reviewId, { versionId: sub2.versionId })
    await runJobsOnce(s.ctx, handlers)
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero', 'DonationEmbed', 'RichText'])

    await rollbackSite(s.ctx, s.admin, firstRelease.id, 'The campaign type was tightened by mistake')
    expect(getTemplateRules(s.ctx, 'campaign')?.requiredBlocks).toEqual(['Hero'])
    expect(currentRelease(s.ctx)?.manifest.templates?.[campaign.id]).toBe(sub.versionId)
    expect(originalRequired).toEqual(['Hero', 'DonationEmbed'])
  })
})
