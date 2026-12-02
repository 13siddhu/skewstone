import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { jobs, versions } from '../server/db/schema'
import { editBrand } from '../server/services/brand'
import { AppError } from '../server/services/errors'
import { runJobsOnce } from '../server/services/jobs'
import { applyPageOps, createPage, getPage } from '../server/services/pages'
import { createPublishHandler, currentRelease } from '../server/services/publish'
import { renderDraftPreview, renderSitePartPreview } from '../server/services/draft-preview'
import { defaultBrandDoc } from '../shared/brand'
import { IMG, setup } from './helpers'
import { publishPage, publishBrand } from '../server/services/publish-now'

const MARKER = 'MARKER9f3c'
const handlers = { publish: createPublishHandler(), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    if (error instanceof AppError) return error.code
    throw error
  }
  return 'ok'
}

function message(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    if (error instanceof AppError) return error.message
    throw error
  }
  return ''
}

function withCss(s: ReturnType<typeof setup>, css: string) {
  const { page } = createPage(s.ctx, s.editor, { title: 'Winter appeal', template: 'standard' })
  applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'add_block', block: { id: 'b_css01', type: 'Hero', props: { heading: 'Keep them warm', image: IMG } } }])
  const draft = getPage(s.ctx, page.id)
  const doc = structuredClone(draft.doc)
  const block = doc.blocks.find((item) => item.id === 'b_css01')
  if (!block) throw new Error('missing section')
  block.css = css
  s.ctx.db.update(versions).set({ doc }).where(eq(versions.id, draft.page.draftVersionId!)).run()
  return page.id
}

describe('custom CSS: one rule at edit time, the same for everyone', () => {
  it('only an admin can write CSS, an editor keeps what is there, and whoever can edit the page can publish it', async () => {
    const s = setup()
    const pageId = withCss(s, '.wrap { color: #123456 }')
    const edited = applyPageOps(s.ctx, s.editor, pageId, getPage(s.ctx, pageId).revision, [{ op: 'update_props', blockId: 'b_css01', props: { heading: 'Still warm' } }])
    expect(edited.doc.blocks.find((block) => block.id === 'b_css01')?.css).toBe('.wrap { color: #123456 }')
    // Writing CSS is gated when it is written, for a person, the assistant and an agent token alike.
    const write = (actor: typeof s.editor) => code(() => applyPageOps(s.ctx, actor, pageId, getPage(s.ctx, pageId).revision, [{ op: 'set_block_css', blockId: 'b_css01', css: '.wrap { color: red }' }]))
    expect(write(s.editor)).toBe('forbidden')
    expect(write({ ...s.editor, aiSessionId: 'ais_css_test' })).toBe('forbidden')
    expect(write({ ...s.editor, agent: { tokenId: 'tok_css_test', tokenName: 'CSS test' } })).toBe('forbidden')
    expect(message(() => applyPageOps(s.ctx, s.editor, pageId, getPage(s.ctx, pageId).revision, [{ op: 'set_block_css', blockId: 'b_css01', css: 'a{}' }]))).toBe('Custom CSS changes need an admin.')
    // Publishing is not gated again: an approver, an editor and a token all publish a page they can edit.
    const { jobId } = publishPage(s.ctx, s.approver, pageId)
    await runJobsOnce(s.ctx, handlers)
    expect(s.ctx.db.select().from(jobs).where(eq(jobs.id, jobId)).get()?.state).toBe('done')
    expect(currentRelease(s.ctx)).toBeDefined()
  })

  it('an editor can publish the removal of a section that has CSS: the right was spent when the CSS was written', async () => {
    const s = setup()
    const pageId = withCss(s, '.wrap { color: #123456 }')
    publishPage(s.ctx, s.admin, pageId)
    while (await runJobsOnce(s.ctx, handlers)) {}
    applyPageOps(s.ctx, s.editor, pageId, getPage(s.ctx, pageId).revision, [
      { op: 'add_block', block: { type: 'RichText', props: { content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Still here.' }] }] } } } },
      { op: 'remove_block', blockId: 'b_css01' },
    ])
    expect(code(() => publishPage(s.ctx, s.editor, pageId))).toBe('ok')
  })

  it('lets an approver publish a later edit that does not change the CSS', async () => {
    const s = setup()
    const pageId = withCss(s, '.wrap { color: #123456 }')
    const first = publishPage(s.ctx, s.admin, pageId)
    while (await runJobsOnce(s.ctx, handlers)) {}
    applyPageOps(s.ctx, s.editor, pageId, getPage(s.ctx, pageId).revision, [{ op: 'update_props', blockId: 'b_css01', props: { heading: 'A new headline' } }])
    const second = publishPage(s.ctx, s.approver, pageId)
  })

  it('requires an admin when brand customCss changes, and not for a colour change', async () => {
    const s = setup()
    const colour = { ...defaultBrandDoc(), tokens: { ...defaultBrandDoc().tokens, accent: '#123456' } }
    const saved = editBrand(s.ctx, s.admin, 0, colour)
    expect(code(() => publishBrand(s.ctx, s.approver))).toBe('forbidden')
    publishBrand(s.ctx, s.admin)
    while (await runJobsOnce(s.ctx, handlers)) {}
    const colourPurge = s.ctx.db.select().from(jobs).where(eq(jobs.kind, 'purge_cache')).all().at(-1)
    expect((colourPurge?.payload as { tags?: string[] } | undefined)?.tags).toEqual(['shell'])

    const sheet = `a { color: red } /* ${MARKER} */`
    editBrand(s.ctx, s.admin, saved.revision, { ...colour, customCss: sheet })
    expect(code(() => publishBrand(s.ctx, s.approver))).toBe('forbidden')
    expect(code(() => publishBrand(s.ctx, s.admin))).toBe('ok')
    while (await runJobsOnce(s.ctx, handlers)) {}
    const cssPurge = s.ctx.db.select().from(jobs).where(eq(jobs.kind, 'purge_cache')).all().at(-1)
    expect((cssPurge?.payload as { tags?: string[] } | undefined)?.tags).toEqual(['shell'])
  })
})

describe('draft preview of bad CSS', () => {
  it('returns a validation error and does not echo the CSS', async () => {
    const s = setup()
    const doc = {
      schemaVersion: 1,
      title: 'Preview',
      seo: { title: null, description: null, image: null, canonical: null, noindex: false },
      blocks: [{ id: 'b_css01', type: 'Hero', v: 1, props: { heading: 'Hi', image: IMG }, css: `a { background: url(javascript:${MARKER}) }` }],
    }
    await expect(renderDraftPreview(s.ctx, doc)).rejects.toMatchObject({ code: 'validation_failed' })
    try {
      await renderDraftPreview(s.ctx, doc)
    } catch (error) {
      expect(error).toBeInstanceOf(AppError)
      const app = error as AppError
      expect(app.message).toMatch(/^Line \d+, column \d+:/)
      expect(app.message).not.toContain(MARKER)
    }
  })

  it('shows the same error for a site-part preview of a stored page', async () => {
    const s = setup()
    const pageId = withCss(s, '.wrap { color: #123456 }')
    const sub = publishPage(s.ctx, s.admin, pageId)
    while (await runJobsOnce(s.ctx, handlers)) {}
    const liveId = getPage(s.ctx, pageId).page.publishedVersionId
    const row = s.ctx.db.select().from(versions).where(eq(versions.id, liveId!)).get()
    const doc = structuredClone(row!.doc) as { blocks: { css?: string }[] }
    doc.blocks[0]!.css = `a { background: url(javascript:${MARKER}) }`
    s.ctx.db.update(versions).set({ doc }).where(eq(versions.id, liveId!)).run()
    await expect(renderSitePartPreview(s.ctx, { parts: [], pageId })).rejects.toMatchObject({ code: 'validation_failed' })
    try {
      await renderSitePartPreview(s.ctx, { parts: [], pageId })
    } catch (error) {
      expect((error as AppError).message).not.toContain(MARKER)
    }
  })
})
