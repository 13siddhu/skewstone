// Build the immutable Riverside Community Pantry snapshot. Demo mode must be off:
// the hostname and indexing locks would refuse the settings this snapshot needs.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../shared/demo'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { newId } from '../../shared/ids'
import { richTextFromParagraphs } from '../../shared/richtext'
import { defaultBrandDoc } from '../../shared/brand'
import { openDb, type DbHandle } from '../db/client'
import { loadMigrationsFromDir } from '../db/migrations-fs'
import { pages } from '../db/schema'
import { createUser } from './auth'
import { editBrand, getBrand, submitBrand } from './brand'
import type { ActingAs, ServiceCtx } from './context'
import { assertCurrentLink, chmodGoldenReadOnly, writeGoldenChecksum } from './demo-sandbox'
import { runJobsOnce, type JobHandlers } from './jobs'
import { createMediaRenditionsHandler, uploadMedia } from './media'
import { applyPageOps, createPage } from './pages'
import { applyPluginRegistry } from './plugins/load'
import { installPluginArchive } from './plugins/install'
import { createPublishHandler } from './publish'
import { createFileReleaseWriter } from './release'
import { approveReview, submitPage } from './reviews'
import { STARTER_TEMPLATES } from './seed-data'
import { updateSettings } from './settings'
import { createEmbed, createSite } from './site'
import { createSitePart, editSitePart, listSiteParts, submitSitePart } from './site-parts'
import { createTemplate } from './templates'

const PANTRY = 'Riverside Community Pantry'
const MEDIA_SRC = join(dirname(fileURLToPath(import.meta.url)), '../../scripts/demo-media')
const PLUGIN_BLOCKS = ['gift-tiers/Tiers', 'match-thermometer/Thermometer', 'testimonials/Testimonials', 'team-grid/Team'] as const

async function drain(ctx: ServiceCtx, handlers: JobHandlers) {
  for (let i = 0; i < 40; i++) {
    if (!(await runJobsOnce(ctx, handlers))) return
  }
  throw new Error('Demo golden jobs did not finish.')
}

async function addPhoto(
  ctx: ServiceCtx,
  actor: ActingAs,
  mediaDir: string,
  file: string,
  filename: string,
  alt: string,
) {
  const path = join(MEDIA_SRC, file)
  if (!existsSync(path)) throw new Error(`Missing demo photo ${file} in ${MEDIA_SRC}`)
  const uploaded = await uploadMedia(ctx, actor, { filename, data: readFileSync(path), mediaDir })
  return { media: uploaded.media.id, alt }
}

async function installOfficialPlugins(ctx: ServiceCtx, actor: ActingAs) {
  const repoDir = process.env.SITEBUILDER_PLUGIN_REPO_DIR
  if (repoDir) {
    const indexPath = join(repoDir, 'index.json')
    if (!existsSync(indexPath)) throw new Error(`No plugin repository index at ${indexPath}.`)
    const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
      plugins: { id: string; archive: string; signature: string }[]
    }
    if (!index.plugins?.length) throw new Error('The plugin repository index has no packages.')
    for (const entry of index.plugins) {
      const result = await installPluginArchive(
        ctx,
        actor,
        readFileSync(join(repoDir, entry.archive)),
        readFileSync(join(repoDir, entry.signature)),
      )
      if (result.status !== 'enabled') throw new Error(`Plugin ${entry.id} installed as ${result.status}, expected enabled.`)
    }
  } else {
    // Tests and unsigned local builds pack official sources. The public demo must pass SITEBUILDER_PLUGIN_REPO_DIR so packages stay Official.
    const { packSource } = await import('../../shared/plugins/repo')
    const official = join(dirname(fileURLToPath(import.meta.url)), '../../plugins/official')
    const { readdirSync, statSync } = await import('node:fs')
    const names = readdirSync(official).filter((name) => statSync(join(official, name)).isDirectory()).sort()
    if (!names.length) throw new Error('No official plugin sources found.')
    for (const name of names) {
      const packed = packSource(join(official, name))
      const result = await installPluginArchive(ctx, actor, packed.archive, null)
      if (result.status !== 'enabled') throw new Error(`Plugin ${name} installed as ${result.status}, expected enabled.`)
    }
  }
  ctx.registry = await applyPluginRegistry(ctx)
}

function publishPart(ctx: ServiceCtx, actor: ActingAs, key: string, doc: unknown) {
  const part = listSiteParts(ctx).find((row) => row.key === key)
  if (!part) throw new Error(`Missing site part ${key}.`)
  // Live starters start at revision 0 with the published document as the draft.
  const revised = editSitePart(ctx, actor, part.id, 0, doc)
  const submitted = submitSitePart(ctx, actor, part.id, { note: 'Demo snapshot' })
  approveReview(ctx, actor, submitted.reviewId, { versionId: submitted.versionId })
  return revised
}

export async function buildDemoGolden(demoRoot: string, opts: { readOnly?: boolean } = {}): Promise<string> {
  if (process.env.SITEBUILDER_DEMO_MODE === '1') throw new Error('Build the golden snapshot with SITEBUILDER_DEMO_MODE unset.')
  const golden = join(demoRoot, 'golden')
  rmSync(golden, { recursive: true, force: true })
  mkdirSync(golden, { recursive: true })
  const mediaDir = join(golden, 'media')
  const siteRoot = join(golden, 'site')
  mkdirSync(mediaDir, { recursive: true })
  mkdirSync(siteRoot, { recursive: true })

  const handle: DbHandle = openDb(join(golden, 'sitebuilder.db'), loadMigrationsFromDir())
  const { db, sqlite } = handle
  const registry = createDefaultRegistry()
  const now = () => new Date()
  const siteId = createSite(
    { db, registry, now },
    {
      name: PANTRY,
      primaryDomain: 'demo.skewstone.com',
      settings: { seo: { allowIndexing: false, robotsTxt: 'User-agent: *\nDisallow: /\n' }, workflow: { selfApproval: true } },
    },
  )
  const ctx: ServiceCtx = { db, siteId, registry, now }
  const { user } = createUser(ctx, { email: DEMO_EMAIL, name: 'Pantry team', role: 'admin', password: DEMO_PASSWORD })
  const actor: ActingAs = { id: user.id, role: user.role, isOperator: false }
  updateSettings(ctx, actor, {
    workflow: { selfApproval: true },
    seo: { allowIndexing: false, robotsTxt: 'User-agent: *\nDisallow: /\n' },
  })
  const parts = [
    ['header', 'header', 'Header', true],
    ['footer', 'footer', 'Footer', true],
    ['menu', 'main', 'Main menu', true],
    ['banner', 'banner', 'Banner', false],
  ] as const
  for (const [kind, key, label, live] of parts) createSitePart(ctx, kind, key, label, actor, { live })
  const { id: embedId } = createEmbed(ctx, actor, { provider: 'virtuous', name: 'Pantry donations', config: { formId: 'riverside-pantry-form' } })

  const handlers: JobHandlers = {
    publish: createPublishHandler(createFileReleaseWriter(siteRoot, { mediaDir })),
    media_renditions: createMediaRenditionsHandler(mediaDir),
  }

  const sample = 'Sample photo for the Skewstone demo, not a real pantry volunteer.'
  const hero = await addPhoto(ctx, actor, mediaDir, 'hero-delivery.webp', 'pantry-delivery.webp', 'Volunteers unloading donated fruit boxes from a van')
  const volunteers = await addPhoto(ctx, actor, mediaDir, 'volunteers-table.webp', 'volunteers-table.webp', 'Three adults in volunteer shirts packing aid boxes at a table')
  const visit = await addPhoto(ctx, actor, mediaDir, 'volunteers-visit.webp', 'volunteers-visit.webp', 'Volunteers offering food and water from labelled boxes at an outdoor table')
  const meals = await addPhoto(ctx, actor, mediaDir, 'meals.webp', 'meals.webp', 'People packing cooked meals into takeaway boxes')
  const produce = await addPhoto(ctx, actor, mediaDir, 'produce.webp', 'produce.webp', 'Crates of fresh peppers, greens and citrus on a market shelf')
  const greens = await addPhoto(ctx, actor, mediaDir, 'greens.webp', 'greens.webp', 'Baskets of leafy greens on a shop counter')
  const bread = await addPhoto(ctx, actor, mediaDir, 'bread.webp', 'bread.webp', 'Three loaves of seeded bread on a wooden table')
  const market = await addPhoto(ctx, actor, mediaDir, 'market.webp', 'market.webp', 'A colourful stall of fresh fruit and vegetables')
  const hands = await addPhoto(ctx, actor, mediaDir, 'give-hands.webp', 'give-hands.webp', 'Open hands holding coins and a note that says make a change')
  const jordan = await addPhoto(ctx, actor, mediaDir, 'person-jordan.webp', 'person-jordan.webp', sample)
  const sam = await addPhoto(ctx, actor, mediaDir, 'person-sam.webp', 'person-sam.webp', sample)
  const riley = await addPhoto(ctx, actor, mediaDir, 'person-riley.webp', 'person-riley.webp', sample)
  const alex = await addPhoto(ctx, actor, mediaDir, 'person-alex.webp', 'person-alex.webp', sample)
  const logo = await addPhoto(ctx, actor, mediaDir, 'logo.png', 'pantry-logo.png', 'Riverside Community Pantry monogram')
  await drain(ctx, handlers)

  await installOfficialPlugins(ctx, actor)

  const widened = Object.fromEntries(
    Object.entries(STARTER_TEMPLATES).map(([key, rules]) => {
      const extra = key === 'story' ? ['testimonials/Testimonials', 'team-grid/Team'] : [...PLUGIN_BLOCKS]
      return [key, { ...rules, allowedBlocks: [...rules.allowedBlocks, ...extra] }]
    }),
  )
  for (const [key, rules] of Object.entries(widened)) createTemplate(ctx, key, rules, user.id)

  const pagesToBuild: { title: string; template: string; slug: string; blocks: { type: string; props: Record<string, unknown> }[] }[] = [
    {
      title: 'Fresh food for Riverside',
      template: 'home',
      slug: '',
      blocks: [
        {
          type: 'Hero',
          props: {
            heading: 'Fresh food for Riverside',
            subheading: 'The pantry team shares groceries from 18 Harbour Lane, Riverside.',
            image: hero,
            cta: { label: 'Get food', href: '/get-food' },
          },
        },
        {
          type: 'Stats',
          props: {
            heading: 'A week at the pantry (sample figures)',
            items: [
              { value: '40+', label: 'bags packed in a typical week' },
              { value: '12', label: 'neighbours on the volunteer rota' },
              { value: '5', label: 'weekday afternoons we are open' },
            ],
          },
        },
        {
          type: 'CardGrid',
          props: {
            heading: 'How you can take part',
            cards: [
              { title: 'Get food', text: 'Come to 18 Harbour Lane on a weekday afternoon. Bring a bag. You do not need a referral.', image: produce, link: { label: 'Opening hours', href: '/get-food' } },
              { title: 'Give food', text: 'Leave unopened tins, rice, pasta or cereal, or use the pantry form.', image: hands, link: { label: 'Ways to give', href: '/give-food' } },
              { title: 'Stories', text: 'A sample week at the pantry, written for this demo.', image: meals, link: { label: 'Read the notes', href: '/stories' } },
            ],
          },
        },
        {
          type: 'TextAndImage',
          props: {
            heading: 'A door on Harbour Lane',
            content: richTextFromParagraphs([
              'Riverside Community Pantry is a fictional charity used for the public demo.',
              'The pantry team packs groceries for neighbours who need them. There is no membership fee.',
            ]),
            image: volunteers,
            layout: 'image-right',
          },
        },
        {
          type: 'Gallery',
          props: {
            heading: 'On the shelves this week',
            images: [produce, greens, bread, market],
          },
        },
        {
          type: 'testimonials/Testimonials',
          props: {
            heading: 'What neighbours say',
            items: [
              { quote: 'I was in and out in ten minutes, and nobody asked me to explain myself.', name: 'Jordan', role: 'Sample quote for this demo', photo: jordan },
              { quote: 'We leave a bag of tins by the door on a Friday. It takes no time at all.', name: 'Sam', role: 'Sample quote for this demo', photo: sam },
              { quote: 'The team packed extra fruit when I said I was cooking for my mum as well.', name: 'Riley', role: 'Sample quote for this demo', photo: riley },
            ],
          },
        },
        {
          type: 'CallToAction',
          props: {
            heading: 'Bring a bag if you can',
            text: 'The door at 18 Harbour Lane, Riverside is open on weekday afternoons.',
            button: { label: 'See opening hours', href: '/get-food' },
          },
        },
      ],
    },
    {
      title: 'About the pantry',
      template: 'standard',
      slug: 'about',
      blocks: [
        {
          type: 'TextAndImage',
          props: {
            heading: 'About the pantry',
            content: richTextFromParagraphs([
              'The pantry team is a group of neighbours. This page does not name real people. The portraits below are sample photos for the demo.',
              'Food is donated by shops and households in Riverside, then given out from 18 Harbour Lane.',
            ]),
            image: visit,
            layout: 'image-right',
          },
        },
        {
          type: 'team-grid/Team',
          props: {
            heading: 'The pantry team',
            intro: 'Sample portraits and names for the demo. These are not real volunteers.',
            people: [
              { name: 'Alex', role: 'Coordinator (sample)', bio: 'Opens the door on weekday afternoons and keeps the volunteer rota.', photo: alex },
              { name: 'Sam', role: 'Volunteer (sample)', bio: 'Packs bags and restocks the shelves after a delivery arrives.', photo: sam },
              { name: 'Jordan', role: 'Volunteer (sample)', bio: 'Meets people at the door and helps carry bags out to the street.', photo: jordan },
              { name: 'Riley', role: 'Volunteer (sample)', bio: 'Sorts donations and writes the weekly shelf list.', photo: riley },
            ],
          },
        },
        {
          type: 'FAQ',
          props: {
            heading: 'Questions people ask',
            items: [
              { question: 'Is this a real charity?', answer: richTextFromParagraphs(['No. Riverside Community Pantry is a fictional organisation built for the Skewstone public demo.']) },
              { question: 'Where is the pantry?', answer: richTextFromParagraphs(['The story is set at 18 Harbour Lane, Riverside. That address is part of the demo and is not a real drop-in.']) },
              { question: 'Can I use this layout on my own site?', answer: richTextFromParagraphs(['Yes. Sign in at the public demo, try the editor, then take the ideas back to your own Skewstone install.']) },
            ],
          },
        },
        {
          type: 'CallToAction',
          props: {
            heading: 'Come and see how it works',
            text: 'Weekday afternoons at 18 Harbour Lane, in this demo story.',
            button: { label: 'Get food', href: '/get-food' },
          },
        },
      ],
    },
    {
      title: 'Get food',
      template: 'standard',
      slug: 'get-food',
      blocks: [
        {
          type: 'TextAndImage',
          props: {
            heading: 'Get food',
            content: richTextFromParagraphs([
              'Come to 18 Harbour Lane, Riverside. Bring a bag. You do not need a referral.',
              'If the shelf you need is empty, tell the pantry team and they will note it for the next delivery.',
            ]),
            image: meals,
            layout: 'image-right',
          },
        },
        {
          type: 'FAQ',
          props: {
            heading: 'Before you visit',
            items: [
              { question: 'When is the door open?', answer: richTextFromParagraphs(['In this demo story, weekday afternoons. There is no live timetable.']) },
              { question: 'Do I need to book?', answer: richTextFromParagraphs(['No. Come along, bring a bag, and take what you need from the shelf.']) },
              { question: 'Can I take food for someone else?', answer: richTextFromParagraphs(['Yes. Say if you are collecting for a neighbour so the team can pack a second bag.']) },
            ],
          },
        },
        { type: 'Gallery', props: { heading: 'Typical shelves', images: [produce, greens, bread] } },
        {
          type: 'CallToAction',
          props: {
            heading: 'Want to give instead?',
            text: 'Unopened tins and dry goods can be left at the same door.',
            button: { label: 'Give food', href: '/give-food' },
          },
        },
      ],
    },
    {
      title: 'Give food',
      template: 'standard',
      slug: 'give-food',
      blocks: [
        {
          type: 'TextAndImage',
          props: {
            heading: 'Give food',
            content: richTextFromParagraphs([
              'Unopened tins, rice, pasta, and cereal can be left at 18 Harbour Lane, Riverside.',
              'Money gifts go through the pantry form below. Skewstone does not take the payment itself. The amounts on this page are examples for the demo.',
            ]),
            image: hands,
            layout: 'image-right',
          },
        },
        {
          type: 'gift-tiers/Tiers',
          props: {
            heading: 'Ways to give (sample amounts)',
            currency: '£',
            tiers: [
              { name: 'A bag of staples', amount: '10', detail: 'Rice, pasta or cereal for a cupboard' },
              { name: 'A week of fruit', amount: '25', detail: 'Fresh produce for a household' },
              { name: 'A trolley shop', amount: '50', detail: 'A fuller shop for the Harbour Lane shelves' },
            ],
          },
        },
        {
          type: 'match-thermometer/Thermometer',
          props: {
            heading: 'This month’s match (sample figures)',
            currency: '£',
            raised: '3200',
            matched: '1600',
            goal: '8000',
          },
        },
        { type: 'DonationEmbed', props: { embed: embedId, heading: 'Give to the pantry', anchor: 'donate' } },
        {
          type: 'CallToAction',
          props: {
            heading: 'Thank you',
            text: 'The pantry team puts gifts on the shelf the same week.',
            button: { label: 'Back to the start', href: '/' },
          },
        },
      ],
    },
    {
      title: 'Stories',
      template: 'story',
      slug: 'stories',
      blocks: [
        {
          type: 'RichText',
          props: {
            content: richTextFromParagraphs([
              'These notes are a sample week at the fictional pantry, written so the demo can show a story page, a before-and-after pair, and photographs.',
              'Nothing here describes a real delivery or a real household.',
            ]),
          },
        },
        {
          type: 'StoryBeforeAfter',
          props: {
            eyebrow: 'A Tuesday morning',
            heading: 'From the van to the shelf',
            content: richTextFromParagraphs([
              'A shop around the corner sent a stack of fruit boxes before lunch. By the afternoon the same fruit was on the shelf at 18 Harbour Lane.',
              'This is a sample story for the demo, not a real delivery.',
            ]),
            quote: 'We had it unpacked before the door opened.',
            attribution: 'A volunteer (sample quote)',
            before: hero,
            beforeCaption: 'Before: donated boxes arriving (sample photo)',
            after: produce,
            afterCaption: 'After: produce set out on the shelf (sample photo)',
            cta: { label: 'Give to the pantry', href: '/give-food' },
          },
        },
        {
          type: 'TextAndImage',
          props: {
            heading: 'Packed meals on a Thursday',
            content: richTextFromParagraphs([
              'Some weeks a neighbouring kitchen sends cooked meals as well as dry goods. The team labels them and gives them out the same afternoon.',
              'Replace this sample with a real note before using the layout on a live site.',
            ]),
            image: meals,
            layout: 'image-left',
          },
        },
        {
          type: 'CallToAction',
          props: {
            heading: 'Help stock next week’s shelf',
            text: 'A gift of any size, or a bag of unopened food, keeps the demo story going.',
            button: { label: 'Give food', href: '/give-food' },
          },
        },
      ],
    },
  ]

  const pageIds: Record<string, string> = {}
  for (const spec of pagesToBuild) {
    const { page } = createPage(ctx, actor, { title: spec.title, template: spec.template, slug: spec.slug })
    pageIds[spec.slug] = page.id
    const edited = applyPageOps(
      ctx,
      actor,
      page.id,
      page.draftRevision,
      spec.blocks.map((block) => ({ op: 'add_block' as const, block })),
    )
    if (edited.revision === page.draftRevision) throw new Error(`No blocks were added to ${spec.title}.`)
    const submitted = submitPage(ctx, actor, page.id, { note: 'Demo snapshot' })
    approveReview(ctx, actor, submitted.reviewId, { versionId: submitted.versionId })
  }
  const home = db.select({ title: pages.title }).from(pages).where(eq(pages.slug, '')).get()
  if (!home) throw new Error('The golden snapshot has no home page.')

  const item = (label: string, slug: string) => ({
    id: newId('block'),
    label,
    target: { type: 'page' as const, pageId: pageIds[slug]! },
    children: [],
  })
  publishPart(ctx, actor, 'main', {
    schemaVersion: 1,
    items: [item('Home', ''), item('About', 'about'), item('Get food', 'get-food'), item('Give food', 'give-food'), item('Stories', 'stories')],
  })
  publishPart(ctx, actor, 'header', {
    schemaVersion: 1,
    style: 'simple',
    menuKey: 'main',
    cta: { label: 'Give food', target: { type: 'page', pageId: pageIds['give-food']! }, icon: 'heart' },
    utility: null,
    appearance: 'light',
    overHero: true,
  })
  publishPart(ctx, actor, 'footer', {
    schemaVersion: 1,
    text: richTextFromParagraphs(['A fictional community pantry at 18 Harbour Lane, Riverside, built for the Skewstone public demo.']),
    contact: { email: null, phone: null, address: '18 Harbour Lane, Riverside' },
    social: [],
    legalMenuKey: null,
    charityNumber: null,
    appearance: 'light',
    layout: 'columns',
    tagline: { lead: 'Fresh food for neighbours', accent: '' },
    contactTitle: 'Visit',
    linksTitle: 'Pages',
    linksMenuKey: 'main',
    legalText: 'A fictional charity for the Skewstone public demo. Not a real organisation.',
  })
  publishPart(ctx, actor, 'banner', {
    schemaVersion: 1,
    enabled: true,
    message: 'This is a public Skewstone demo. The pantry is fictional.',
    link: { label: 'About the demo', target: { type: 'page', pageId: pageIds.about! } },
    tone: 'info',
  })

  const brand = getBrand(ctx)
  editBrand(ctx, actor, brand.revision, { ...defaultBrandDoc(), logoMediaId: logo.media, menuStyle: 'simple' })
  const brandSubmit = submitBrand(ctx, actor, { note: 'Demo snapshot' })
  approveReview(ctx, actor, brandSubmit.reviewId, { versionId: brandSubmit.versionId })

  await drain(ctx, handlers)

  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  sqlite.close()
  rmSync(join(golden, 'sitebuilder.db-wal'), { force: true })
  rmSync(join(golden, 'sitebuilder.db-shm'), { force: true })
  assertCurrentLink(golden)
  writeGoldenChecksum(golden)
  if (opts.readOnly) chmodGoldenReadOnly(golden)
  return golden
}
