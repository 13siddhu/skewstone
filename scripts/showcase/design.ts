// Showcase design pass. Opens a COPY of the showcase base (never the public golden), applies the
// brand, header/footer/banner and page changes through the normal services, then publishes.
//   tsx scripts/showcase/design.ts <dataDir> [variant a|b|c]
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { DEMO_EMAIL } from '../../shared/demo'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { richTextFromParagraphs } from '../../shared/richtext'
import { openDb } from '../../server/db/client'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { pages, users } from '../../server/db/schema'
import { editBrand, getBrand, submitBrand } from '../../server/services/brand'
import type { ActingAs, ServiceCtx } from '../../server/services/context'
import { runJobsOnce, type JobHandlers } from '../../server/services/jobs'
import { createMediaRenditionsHandler } from '../../server/services/media'
import { applyPageOps, getPage } from '../../server/services/pages'
import { applyPluginRegistry } from '../../server/services/plugins/load'
import { createPublishHandler } from '../../server/services/publish'
import { createFileReleaseWriter } from '../../server/services/release'
import { approveReview, submitPage } from '../../server/services/reviews'
import { getOnlySite } from '../../server/services/site'
import { editSitePart, getSitePart, listSiteParts, submitSitePart } from '../../server/services/site-parts'

const HERE = dirname(fileURLToPath(import.meta.url))
const root = process.argv[2]
const variant = (process.argv[3] ?? 'a') as 'a' | 'b' | 'c'
if (!root) throw new Error('usage: design.ts <dataDir> [variant]')
const golden = join(root, 'golden')

const SERIF = 'Georgia, "Times New Roman", serif'
const WARM = { ink: '#2b2019', paper: '#fbf6ec', muted: '#6a5d51', accent: '#b4441c', accentInk: '#fffaf2', line: '#e7dac6', band: '#f2e8d8', urgent: '#8b1e1e', celebrate: '#2f5d3f', highlight: '#e8a93a' }
const GREEN = { ink: '#1c2a22', paper: '#faf7ee', muted: '#56635a', accent: '#2c6a49', accentInk: '#fffdf6', line: '#ddd8c4', band: '#ece8d6', urgent: '#8b1e1e', celebrate: '#2c6a49', highlight: '#e3a73c' }
const tokens = variant === 'b' ? GREEN : WARM
const headingFont = variant === 'c' ? null : SERIF
const rootVars = headingFont ? `:root{--font-serif:${SERIF}}\n` : ''

const { db, sqlite } = openDb(join(golden, 'sitebuilder.db'), loadMigrationsFromDir())
const site = getOnlySite(db)!
const registry = createDefaultRegistry()
const ctx: ServiceCtx = { db, siteId: site.id, registry, now: () => new Date() }
const u = db.select().from(users).where(eq(users.email, DEMO_EMAIL)).get()!
const actor: ActingAs = { id: u.id, role: u.role, isOperator: false }
ctx.registry = await applyPluginRegistry(ctx)
const handlers: JobHandlers = {
  publish: createPublishHandler(createFileReleaseWriter(join(golden, 'site'), { mediaDir: join(golden, 'media') })),
  media_renditions: createMediaRenditionsHandler(join(golden, 'media')),
}
async function drain() {
  for (let i = 0; i < 60; i++) if (!(await runJobsOnce(ctx, handlers))) return
  throw new Error('jobs did not finish')
}

// ---- brand: tokens, fonts, site CSS
{
  const b = getBrand(ctx)
  const css = rootVars + readFileSync(join(HERE, 'design', 'site.css'), 'utf8')
  const res = editBrand(ctx, actor, b.revision, { ...b.doc, tokens, fonts: { body: b.doc.fonts.body, heading: headingFont }, customCss: css })
  if (res.warnings.length) console.log('brand warnings', res.warnings.map((w) => w.message))
  const s = submitBrand(ctx, actor, { note: 'Showcase design pass' })
  approveReview(ctx, actor, s.reviewId, { versionId: s.versionId })
}

// ---- media by alt text, collected from the existing pages
const media: Record<string, { media: string; alt: string }> = {}
const walk = (v: unknown) => {
  if (Array.isArray(v)) return v.forEach(walk)
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    if (typeof o.media === 'string' && typeof o.alt === 'string') media[o.alt] = { media: o.media, alt: o.alt }
    Object.values(o).forEach(walk)
  }
}
const pageBySlug: Record<string, string> = {}
for (const p of db.select({ id: pages.id, slug: pages.slug }).from(pages).all()) {
  pageBySlug[p.slug] = p.id
  walk(getPage(ctx, p.id).doc)
}
const img = (needle: string) => {
  const hit = Object.values(media).find((m) => m.alt.toLowerCase().includes(needle))
  if (!hit) throw new Error(`no image matching ${needle}`)
  return hit
}

type Op = Parameters<typeof applyPageOps>[4][number]
async function editPage(slug: string, build: (blocks: { id: string; type: string; props: Record<string, any> }[]) => Op[]) {
  const id = pageBySlug[slug]
  if (!id) throw new Error(`no page ${slug}`)
  const cur = getPage(ctx, id)
  const blocks = (cur.doc as any).blocks as { id: string; type: string; props: Record<string, any> }[]
  const ops = build(blocks)
  applyPageOps(ctx, actor, id, cur.revision, ops)
  const sub = submitPage(ctx, actor, id, { note: 'Showcase design pass' })
  approveReview(ctx, actor, sub.reviewId, { versionId: sub.versionId })
}
const byType = (blocks: { id: string; type: string }[], type: string, n = 0) => blocks.filter((b) => b.type === type)[n]!
let heroN = 0
const hero = (heading: string, subheading: string, image: { media: string; alt: string }, pos = 'center', cta?: { label: string; href: string }): Op[] => {
  const id = `b_hero${String(++heroN).padStart(2, '0')}x`
  return [
    { op: 'add_block', index: 0, block: { id, type: 'Hero', props: { heading, subheading, image, ...(cta ? { cta } : {}) } } },
    { op: 'set_block_css', blockId: id, css: `.hero-media img{object-position:${pos}}` },
  ]
}
await editPage('', (b) => [
  { op: 'set_block_css', blockId: byType(b, 'Hero').id, css: '&{min-height:min(90vh,54rem)}@media (max-width:700px){&{min-height:min(82svh,38rem)}}' },
  { op: 'update_props', blockId: byType(b, 'Stats').id, props: { background: 'warm', heading: 'A week at the pantry (sample figures)' } },
  { op: 'update_props', blockId: byType(b, 'TextAndImage').id, props: { background: 'card' } },
])
await editPage('about', (b) => [
  ...hero('About the pantry', 'A group of neighbours, a door on Harbour Lane, and a lot of tins.', img('three adults in volunteer shirts'), 'center 30%'),
  { op: 'update_props', blockId: byType(b, 'TextAndImage').id, props: { heading: 'Who we are', background: 'card' } },
])
await editPage('get-food', (b) => [
  ...hero('Get food', 'Weekday afternoons at 18 Harbour Lane. Bring a bag. No referral needed.', img('crates of fresh peppers'), 'center 40%'),
  { op: 'update_props', blockId: byType(b, 'TextAndImage').id, props: { heading: 'Come as you are', background: 'card' } },
])
await editPage('give-food', (b) => [
  ...hero('Give food', 'Tins on the shelf or a gift to the pantry. Both land the same week.', img('baskets of leafy greens'), 'center 55%', { label: 'Give a gift', href: '#donate' }),
  { op: 'update_props', blockId: byType(b, 'TextAndImage').id, props: { heading: 'Two ways to give', background: 'card' } },
])
await editPage('stories', (b) => [
  ...hero('Stories from the pantry', 'A sample week on Harbour Lane, told in photographs.', img('colourful stall'), 'center 40%'),
  { op: 'update_props', blockId: byType(b, 'TextAndImage').id, props: { background: 'card' } },
])

// ---- site parts: dark footer, tidier banner
function part(key: string, edit: (doc: any) => any) {
  const p = listSiteParts(ctx).find((r) => r.key === key)!
  const cur = getSitePart(ctx, p.id)
  editSitePart(ctx, actor, p.id, cur.revision, edit(JSON.parse(JSON.stringify(cur.doc))))
  const s = submitSitePart(ctx, actor, p.id, { note: 'Showcase design pass' })
  approveReview(ctx, actor, s.reviewId, { versionId: s.versionId })
}
part('footer', (d) => ({ ...d, appearance: 'dark', contact: { email: 'hello@riverside-pantry.example', phone: '01632 960 123', address: '18 Harbour Lane, Riverside' } }))

await drain()
sqlite.pragma('wal_checkpoint(TRUNCATE)')
sqlite.close()
console.log('designed', variant, golden)
