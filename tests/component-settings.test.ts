// Per-type site settings: CSS for every section of a type (scoped by data-sb-type, pinned on releases, restored on
// rollback) and schema-checked default props for new placements only. GUI and agent share one service.
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { componentCss } from '../shared/css/component'
import { sanitizeCss } from '../shared/css/sanitize'
import { componentSettings } from '../server/db/schema'
import { runJobsOnce } from '../server/services/jobs'
import { applyPageOps, createPage, getPage } from '../server/services/pages'
import { listComponents, saveComponentSettings, withComponentDefaults } from '../server/services/components'
import { renderComponentPreview, renderDraftPreview } from '../server/services/draft-preview'
import { createPublishHandler, currentRelease, rollbackSite } from '../server/services/publish'
import { publishPage } from '../server/services/publish-now'
import { loadPageDoc, loadSiteRenderContext, renderPageHtml } from '../server/services/render'
import { ADMIN_OPERATIONS } from '../server/services/agent/admin-operations'
import { setup } from './helpers'

const handlers = { publish: createPublishHandler(), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }
const drain = async (s: ReturnType<typeof setup>) => { while (await runJobsOnce(s.ctx, handlers)) {} }
const quote = { op: 'add_block' as const, block: { type: 'Quote', props: { text: 'Kind words' } } }

async function livePage(s: ReturnType<typeof setup>) {
  const { page } = createPage(s.ctx, s.editor, { title: 'Q', template: 'standard' })
  applyPageOps(s.ctx, s.editor, page.id, 0, [quote])
  publishPage(s.ctx, s.admin2, page.id)
  await drain(s)
  return page
}

async function releaseHtml(s: ReturnType<typeof setup>, pageId: string) {
  const release = currentRelease(s.ctx)!
  const entry = release.manifest.pages[pageId]!
  const site = loadSiteRenderContext(s.ctx, release.manifest)
  return (await renderPageHtml({ doc: loadPageDoc(s.ctx, entry.versionId), pageId, versionId: entry.versionId, path: entry.path, site })).html
}

describe('type CSS scope', () => {
  it('scopes core types to data-sb-type and plugin types to data-sb-plugin', () => {
    expect(componentCss('Quote', 'blockquote { color: #123456; }', 'emit')).toContain('[data-sb-type="Quote"]')
    expect(componentCss('acme-note/Note', '.note { color: #123456; }', 'emit')).toContain('[data-sb-plugin="acme-note/Note"]')
    expect(() => sanitizeCss('a{color:red}', { scope: 'type', blockType: 'bad type', mode: 'emit' })).toThrow()
  })
})

describe('section type CSS', () => {
  it('saves, re-renders, pins on the release, draws the hook only when set, and a rollback restores it', async () => {
    const s = setup()
    const page = await livePage(s)
    const before = currentRelease(s.ctx)!
    expect(await releaseHtml(s, page.id)).not.toContain('data-sb-type')

    const saved = saveComponentSettings(s.ctx, s.editor, 'Quote', { css: 'blockquote { color: #123456; }' })
    expect(saved.rebuilding).toBe(true)
    await drain(s)
    const after = currentRelease(s.ctx)!
    expect(after.id).not.toBe(before.id)
    expect(after.manifest.componentCss).toEqual({ Quote: 'blockquote { color: #123456; }' })
    const html = await releaseHtml(s, page.id)
    expect(html).toContain('data-sb-type="Quote"')
    expect(html).toMatch(/\[data-sb-type="Quote"\][^{]*blockquote/)

    await rollbackSite(s.ctx, s.admin, before.id, 'Quote colour was wrong')
    expect(s.ctx.db.select().from(componentSettings).where(eq(componentSettings.type, 'Quote')).get()?.css).toBeNull()
    expect(await releaseHtml(s, page.id)).not.toContain('data-sb-type')
  })

  it('refuses bad CSS with where it is, unknown types, and people below editor', () => {
    const s = setup()
    expect(() => saveComponentSettings(s.ctx, s.editor, 'Quote', { css: 'a { background: url(javascript:alert(1)); }' })).toThrow()
    expect(() => saveComponentSettings(s.ctx, s.editor, 'Nope', { css: 'a{}' })).toThrow(/section type/)
    expect(() => saveComponentSettings(s.ctx, s.publisher, 'Quote', { css: 'a{}' })).toThrow()
    expect(() => listComponents(s.ctx, s.publisher)).toThrow()
    expect(listComponents(s.ctx, s.editor).find((c) => c.type === 'Quote')).toMatchObject({ label: expect.any(String), css: '', defaults: {} })
  })

  it('previews unsaved CSS and the saved CSS in the page editor preview', async () => {
    const s = setup()
    const live = await renderComponentPreview(s.ctx, { type: 'Quote', css: 'blockquote { color: #abcdef; }' })
    expect(live.html).toContain('#abcdef')
    expect(live.html).toContain('data-sb-type="Quote"')
    await expect(renderComponentPreview(s.ctx, { type: 'Quote', css: '</style>' })).rejects.toThrow()
    saveComponentSettings(s.ctx, s.editor, 'Quote', { css: 'blockquote { color: #fedcba; }' })
    const draft = await renderDraftPreview(s.ctx, { schemaVersion: 1, title: 'P', seo: {}, blocks: [{ id: 'b_aaaa1111', type: 'Quote', v: 1, props: { text: 'Hi' } }] })
    expect(draft.html).toContain('#fedcba')
  })
})

describe('section type defaults', () => {
  it('checks defaults against the schema and fills new placements only', async () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'D', template: 'standard' })
    applyPageOps(s.ctx, s.editor, page.id, 0, [quote])
    expect(() => saveComponentSettings(s.ctx, s.editor, 'Quote', { defaults: { colour: 'red' } })).toThrow(/no colour field/)
    expect(() => saveComponentSettings(s.ctx, s.editor, 'Quote', { defaults: { attribution: 42 } })).toThrow()
    const saved = saveComponentSettings(s.ctx, s.editor, 'Quote', { defaults: { attribution: 'A supporter' } })
    expect(saved).toMatchObject({ defaults: { attribution: 'A supporter' }, rebuilding: false })
    expect(withComponentDefaults(s.ctx, 'Quote', { text: 'New' })).toEqual({ attribution: 'A supporter', text: 'New' })
    expect(withComponentDefaults(s.ctx, 'Quote', { text: 'New', attribution: 'Given' }).attribution).toBe('Given')
    const existing = getPage(s.ctx, page.id).doc.blocks[0]!
    expect(existing.props.attribution).toBeUndefined()
    const preview = await renderComponentPreview(s.ctx, { type: 'Quote' })
    expect(preview.html).toContain('A supporter')
  })

  it('is one agent tool with the same checks', () => {
    const op = ADMIN_OPERATIONS.find((o) => o.name === 'set_component_style')!
    expect(op.level).toBe('manage')
    expect(op.input.safeParse({ type: 'Quote', css: 'a{}', reason: 'The owner asked for it.' }).success).toBe(true)
  })
})
