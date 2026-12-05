// Showcase step 3: a from-scratch landing page, built only through the platform's own services (createPage,
// applyPageOps, the brand pack and publish), on a COPY of the showcase data (never the public golden).
// Also turns on the hosted serif for headings and sets the donation preview to pounds on Give food.
//   tsx scripts/showcase/landing.ts <dataDir>
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { DEMO_EMAIL } from '../../shared/demo'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { HOSTED_FONTS } from '../../shared/fonts'
import { richTextFromParagraphs } from '../../shared/richtext'
import { accessOf } from '../../server/services/people-access'
import { openSiteWithInstall } from '../../server/services/install-db'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { pages, users } from '../../server/db/schema'
import { editBrand, getBrand } from '../../server/services/brand'
import type { ActingAs, ServiceCtx } from '../../server/services/context'
import { runJobsOnce, type JobHandlers } from '../../server/services/jobs'
import { createMediaRenditionsHandler, getMedia, updateMedia } from '../../server/services/media'
import { applyPageOps, createPage, getPage } from '../../server/services/pages'
import { applyPluginRegistry } from '../../server/services/plugins/load'
import { createPublishHandler } from '../../server/services/publish'
import { createFileReleaseWriter } from '../../server/services/release'
import { publishBrand, publishPage } from '../../server/services/publish-now'
import { listEmbeds } from '../../server/services/site'
import { siteIdOfFile } from '../../server/services/site-runtime'

const root = process.argv[2]
if (!root) throw new Error('usage: landing.ts <dataDir>')
const golden = join(root, 'golden')
const { db, sqlite } = openSiteWithInstall(join(golden, 'sitebuilder.db'), loadMigrationsFromDir())
const site = { id: siteIdOfFile(db)! }
const ctx: ServiceCtx = { db, siteId: site.id, registry: createDefaultRegistry(), now: () => new Date() }
const u = db.select().from(users).where(eq(users.email, DEMO_EMAIL)).get()!
const actor: ActingAs = { id: u.id, role: accessOf(ctx, u.id)!.role, isOperator: false }
ctx.registry = await applyPluginRegistry(ctx)
const handlers: JobHandlers = {
  publish: createPublishHandler(createFileReleaseWriter(join(golden, 'site'), { mediaDir: join(golden, 'media') })),
  media_renditions: createMediaRenditionsHandler(join(golden, 'media')),
}
async function drain() {
  for (let i = 0; i < 60; i++) if (!(await runJobsOnce(ctx, handlers))) return
  throw new Error('jobs did not finish')
}
const publish = (id: string, note: string) => {
  publishPage(ctx, actor, id, { note })
}

// ---- brand: headings in the hosted Source Serif 4 (no third-party font loading)
{
  const b = getBrand(ctx)
  editBrand(ctx, actor, b.revision, { ...b.doc, fonts: { body: b.doc.fonts.body, heading: HOSTED_FONTS['source-serif-4'].stack, hosted: ['source-serif-4'] } })
  publishBrand(ctx, actor, { note: 'Showcase step 3: hosted serif headings' })
}

// ---- images already in the library, by alt text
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
const portrait = (n: number) => Object.values(media).filter((m) => m.alt.startsWith('Sample photo'))[n]!
const embed = listEmbeds(ctx).find((e) => e.provider === 'virtuous')!
const doc = (...paras: string[]) => richTextFromParagraphs(paras)

// ---- Give food: the donation preview shows pounds, like the rest of the page
{
  const id = pageBySlug['give-food']!
  const cur = getPage(ctx, id)
  const form = (cur.doc as any).blocks.find((b: any) => b.type === 'DonationEmbed')
  applyPageOps(ctx, actor, id, cur.revision, [{ op: 'update_props', blockId: form.id, props: { currency: '£' } }])
  publish(id, 'Showcase step 3: pounds on the donation preview')
}

// ---- the landing page, from an empty standard page
if (!pageBySlug['winter-appeal']) {
  const { page } = createPage(ctx, actor, { title: 'Winter appeal', template: 'standard', slug: 'winter-appeal' })
  const cur = getPage(ctx, page.id)
  const existing = ((cur.doc as any).blocks as { id: string }[]).map((b) => ({ op: 'remove_block' as const, blockId: b.id }))
  type Op = Parameters<typeof applyPageOps>[4][number]
  const add = (id: string, type: string, props: Record<string, unknown>, css?: string): Op[] => [
    { op: 'add_block', block: { id, type, props } } as Op,
    ...(css ? [{ op: 'set_block_css', blockId: id, css } as Op] : []),
  ]
  // Frame the hero photo by its focal point (40% down), not per-section CSS.
  {
    const hero = img('unloading donated fruit')
    const row = getMedia(ctx, hero.media).media
    if (row.width && row.height) updateMedia(ctx, actor, hero.media, { focalX: Math.round(row.width / 2), focalY: Math.round(row.height * 0.4) })
  }
  const ops: Op[] = [
    ...existing,
    { op: 'set_seo', title: 'Winter appeal', description: 'Help fill the Harbour Lane shelves this winter. A sample appeal page for the Skewstone demo.' } as Op,
    ...add('b_wahero1', 'Hero', { heading: 'Fill the winter shelves', subheading: 'Cold months mean more knocks on the pantry door. Help us keep the shelves full until spring.', image: img('unloading donated fruit'), cta: { label: 'Give to the appeal', href: '#donate' }, tone: 'primary', mode: 'image', size: 'tall' }),
    ...add('b_wastats', 'Stats', { heading: 'Last winter on Harbour Lane (sample figures)', items: [{ value: '1,800', label: 'bags packed between November and February' }, { value: '3×', label: 'more first-time visitors in January' }, { value: '£12', label: 'keeps a family in staples for a week' }], background: 'warm' }),
    ...add('b_wastory', 'TextAndImage', { heading: 'Why winter is different', content: doc('Heating bills go up and the shelves go down. In a sample winter the pantry sees three times as many first-time visitors in January as in July.', 'Every gift to this appeal goes on the shelf the same week: rice, tins, cereal and fresh fruit from Riverside shops. The figures on this page are examples for the demo.'), image: img('volunteers offering food'), layout: 'image-right', background: 'card' }),
    ...add('b_watiers', 'gift-tiers/Tiers', { heading: 'Choose your gift (sample amounts)', currency: '£', tiers: [{ name: 'Warm breakfasts', amount: '12', detail: 'Porridge, milk and fruit for a family for a week' }, { name: 'A winter bag', amount: '30', detail: 'Tins, pasta, rice and a hot-drinks box' }, { name: 'A month of staples', amount: '75', detail: 'Keeps one cupboard stocked until February' }] }),
    ...add('b_wamatch', 'match-thermometer/Thermometer', { heading: 'Doubled until 31 January (sample figures)', currency: '£', raised: '6400', matched: '3200', goal: '15000' }),
    ...add('b_wavoice', 'testimonials/Testimonials', { heading: 'Why neighbours give', items: [{ quote: 'We drop a bag of tins on the way to school. It is the easiest good thing we do all week.', name: 'Sam', role: 'Sample quote for this demo', photo: portrait(1) }, { quote: 'Last January I needed the pantry. This year I set up a monthly gift.', name: 'Riley', role: 'Sample quote for this demo', photo: portrait(2) }] }),
    ...add('b_wafaq01', 'FAQ', { heading: 'Before you give', items: [
      { question: 'Where does the money go?', answer: doc('Straight onto the shelves: food bought from Riverside shops the same week. This is a fictional appeal for the Skewstone demo.') },
      { question: 'Can I give food instead?', answer: doc('Yes. Leave unopened tins, rice, pasta and cereal at 18 Harbour Lane on a weekday afternoon (a demo address).') },
      { question: 'Is the match real?', answer: doc('No. The match and every figure on this page are sample numbers for the demo.') },
    ] }),
    ...add('b_waform1', 'DonationEmbed', { embed: embed.id, heading: 'Give to the winter appeal', anchor: 'donate', currency: '£' }),
    ...add('b_wacta01', 'CallToAction', { heading: 'Can you give time instead?', text: 'Saturday packing shifts run all winter. Two hours makes forty bags.', button: { label: 'About the pantry', href: '/about' }, tone: 'accent' }),
  ]
  applyPageOps(ctx, actor, page.id, cur.revision, ops)
  publish(page.id, 'Showcase step 3: winter appeal landing page')
}

await drain()
sqlite.pragma('wal_checkpoint(TRUNCATE)')
sqlite.close()
console.log('done')
