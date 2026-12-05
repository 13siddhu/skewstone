// Lumenvale Group: a fictional engineering and infrastructure company, the second site of the public demo and the
// `lumenvale` site template (ADR 0021 phase 6). It shows Skewstone for a large organisation: a corporate home page,
// about, services, a dated news section and contact. The photos are abstract artwork drawn here from SVG, so the
// repository carries no image files and no licences. News dates are counted back from the build date, so every demo
// release looks freshly updated.
import sharp from 'sharp'
import { newId } from '../../shared/ids'
import { richTextFromParagraphs } from '../../shared/richtext'
import { defaultBrandDoc } from '../../shared/brand'
import { editBrand, getBrand } from './brand'
import type { ActingAs, ServiceCtx } from './context'
import { runJobsOnce, type JobHandlers } from './jobs'
import { createMediaRenditionsHandler, updateMedia, uploadMedia } from './media'
import { applyPageOps, createPage } from './pages'
import { createPublishHandler } from './publish'
import { createFileReleaseWriter } from './release'
import { publishBrand, publishPage, publishSitePart } from './publish-now'
import { STARTER_TEMPLATES } from './seed-data'
import { updateSettings } from './settings'
import { createSitePart, editSitePart, listSiteParts } from './site-parts'
import { createTemplate } from './templates'

export const CORPORATE_NAME = 'Lumenvale Group'
export const CORPORATE_SLUG = 'lumenvale'
const DEMO_ADMIN_URL = 'https://demo-admin.skewstone.com/'

const TOKENS = {
  ink: '#13202f',
  paper: '#ffffff',
  muted: '#4a5868',
  accent: '#0b5d73',
  accentInk: '#ffffff',
  line: '#dde3ea',
  band: '#eef3f7',
  urgent: '#9b1c1c',
  celebrate: '#0b5d73',
  highlight: '#e0a526',
}

type Palette = [string, string, string]

/** Abstract artwork: a gradient field with soft light bands and a fine grid, like an architectural night shot. */
export function artworkSvg(palette: Palette, seed: number, width = 1600, height = 900): string {
  const [a, b, c] = palette
  let s = seed
  const rand = () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
  const bands = Array.from({ length: 7 }, (_, i) => {
    const y = Math.round(height * (0.15 + rand() * 0.75))
    const h = Math.round(18 + rand() * 90)
    const op = (0.06 + rand() * 0.16).toFixed(2)
    const skew = Math.round(-200 + rand() * 400)
    return `<polygon points="0,${y} ${width},${y + skew} ${width},${y + skew + h} 0,${y + h}" fill="${i % 2 ? c : '#ffffff'}" opacity="${op}"/>`
  }).join('')
  const grid = Array.from({ length: 24 }, (_, i) => `<line x1="${Math.round((i * width) / 24)}" y1="0" x2="${Math.round((i * width) / 24 - 220)}" y2="${height}" stroke="#ffffff" stroke-opacity="0.05" stroke-width="2"/>`).join('')
  const cx = Math.round(width * (0.55 + rand() * 0.3))
  const cy = Math.round(height * (0.2 + rand() * 0.3))
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
<radialGradient id="r" cx="${cx}" cy="${cy}" r="${Math.round(width * 0.45)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c}" stop-opacity="0.55"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#r)"/>${grid}${bands}</svg>`
}

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<rect width="512" height="512" rx="96" fill="#0b5d73"/>
<path d="M136 120h56v216h184v56H136z" fill="#ffffff"/>
<path d="M248 120h128v56H248z" fill="#e0a526"/></svg>`

async function drain(ctx: ServiceCtx, handlers: JobHandlers) {
  for (let i = 0; i < 60; i++) {
    if (!(await runJobsOnce(ctx, handlers))) return
  }
  throw new Error('Lumenvale jobs did not finish.')
}

function publishPart(ctx: ServiceCtx, actor: ActingAs, key: string, doc: unknown) {
  const part = listSiteParts(ctx).find((row) => row.key === key)
  if (!part) throw new Error(`Missing site part ${key}.`)
  editSitePart(ctx, actor, part.id, 0, doc)
  publishSitePart(ctx, actor, part.id, { note: 'Demo snapshot' })
}

const DAY = 24 * 3600_000
function longDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export interface NewsPost {
  slug: string
  title: string
  daysAgo: number
  summary: string
  body: string[]
}

export const NEWS: NewsPost[] = [
  {
    slug: 'harbour-district-heat-network',
    title: 'Harbour District heat network goes live',
    daysAgo: 3,
    summary: 'Twelve kilometres of new pipework now carry recovered heat to 4,800 homes and two hospitals.',
    body: [
      'The Harbour District heat network, designed and built by Lumenvale Energy Systems, began supplying homes this week after a two-year programme.',
      'Waste heat from the district’s data centres and the wastewater plant is captured, raised to the right temperature and sent through twelve kilometres of insulated pipe.',
      '“The best energy is the energy a city already makes,” said programme director Ines Okafor. “This network turns it into warm homes.”',
    ],
  },
  {
    slug: 'northgate-logistics-hub-opens',
    title: 'Northgate logistics hub opens to its first tenants',
    daysAgo: 10,
    summary: 'A rail-connected hub that moves freight off the motorway and onto electric last-mile fleets.',
    body: [
      'Northgate, our largest logistics hub to date, welcomed its first tenants on schedule.',
      'Every bay is rail-connected, and charging for 300 electric vans is built in from day one, so freight arrives by train and leaves without diesel.',
      'The site’s operating system, built by Lumenvale Digital, books slots for trains, trucks and vans in one plan.',
    ],
  },
  {
    slug: 'annual-sustainability-report-2026',
    title: 'Our 2026 sustainability report',
    daysAgo: 18,
    summary: 'Scope 1 and 2 emissions down 31% since 2022, and every new project now carries a whole-life carbon budget.',
    body: [
      'Today we published our 2026 sustainability report.',
      'Operational emissions are down 31% since our 2022 baseline. Every new project now starts with a whole-life carbon budget that the client signs off alongside cost and programme.',
      'The full report, with our methods and the figures behind them, is available from our investor relations team.',
    ],
  },
  {
    slug: 'river-valley-water-contract',
    title: 'Lumenvale selected for River Valley water upgrade',
    daysAgo: 27,
    summary: 'A ten-year partnership to renew treatment works and cut leakage across the valley.',
    body: [
      'River Valley Water has selected Lumenvale Water & Environment as its partner for a ten-year renewal programme.',
      'The work covers three treatment works, smart metering for 210,000 homes and a leakage programme that uses acoustic sensors to find leaks before they surface.',
    ],
  },
  {
    slug: 'graduate-programme-2027',
    title: 'Applications open for our 2027 graduate programme',
    daysAgo: 41,
    summary: 'Two-year rotations across engineering, data and project delivery, in six countries.',
    body: [
      'Applications are now open for the Lumenvale graduate programme starting in September 2027.',
      'Graduates rotate through three of our businesses over two years, with a mentor in each and a project they own from the first month.',
    ],
  },
]

/**
 * Fill a fresh site (no pages or page types yet) with Lumenvale: artwork, page types, pages including a dated news
 * section, header, footer, menu, banner and brand, all published. `siteRoot` holds releases and `current`.
 */
export async function seedCorporate(
  ctx: ServiceCtx,
  actor: ActingAs,
  opts: { mediaDir: string; siteRoot: string; adminUrl?: string; buildDate?: Date },
): Promise<void> {
  const { mediaDir, siteRoot } = opts
  const adminUrl = opts.adminUrl ?? DEMO_ADMIN_URL
  const built = opts.buildDate ?? ctx.now()
  updateSettings(ctx, actor, { seo: { allowIndexing: false, robotsTxt: 'User-agent: *\nDisallow: /\n' } })
  const parts = [
    ['header', 'header', 'Header', true],
    ['footer', 'footer', 'Footer', true],
    ['menu', 'main', 'Main menu', true],
    ['banner', 'banner', 'Banner', false],
  ] as const
  for (const [kind, key, label, live] of parts) createSitePart(ctx, kind, key, label, actor, { live })
  for (const [key, rules] of Object.entries(STARTER_TEMPLATES)) createTemplate(ctx, key, rules, actor.id)

  const handlers: JobHandlers = {
    publish: createPublishHandler(createFileReleaseWriter(siteRoot, { mediaDir })),
    media_renditions: createMediaRenditionsHandler(mediaDir),
  }
  const art = async (file: string, palette: Palette, seed: number, alt: string) => {
    const data = await sharp(Buffer.from(artworkSvg(palette, seed))).webp({ quality: 82 }).toBuffer()
    const uploaded = await uploadMedia(ctx, actor, { filename: file, data, mediaDir })
    updateMedia(ctx, actor, uploaded.media.id, { alt })
    return { media: uploaded.media.id, alt }
  }
  const hero = await art('lumenvale-city.webp', ['#0d1b2a', '#0b5d73', '#e0a526'], 7, 'Abstract artwork of city lights at dusk in deep blue and gold')
  const energy = await art('lumenvale-energy.webp', ['#1b2a1f', '#2f7d4f', '#d8e86b'], 11, 'Abstract artwork in green and lime suggesting clean energy')
  const logistics = await art('lumenvale-logistics.webp', ['#1c1f33', '#3b4a9c', '#7fc8f8'], 23, 'Abstract artwork in indigo and sky blue suggesting moving freight')
  const water = await art('lumenvale-water.webp', ['#062a36', '#0e7c86', '#9be3de'], 31, 'Abstract artwork in teal and aqua suggesting water')
  const digital = await art('lumenvale-digital.webp', ['#1a1023', '#5b2a86', '#f08bd2'], 43, 'Abstract artwork in violet and pink suggesting data networks')
  const people = await art('lumenvale-people.webp', ['#2a1a12', '#a3542a', '#f3c98b'], 59, 'Abstract artwork in warm copper tones')
  const logoUpload = await uploadMedia(ctx, actor, { filename: 'lumenvale-logo.png', data: await sharp(Buffer.from(LOGO_SVG)).png().toBuffer(), mediaDir })
  updateMedia(ctx, actor, logoUpload.media.id, { alt: 'Lumenvale Group logo' })
  await drain(ctx, handlers)
  const newsArt = [energy, logistics, people, water, digital]

  const ids: Record<string, string> = {}
  const build = (spec: { key: string; title: string; template: string; slug: string; parentKey?: string; description: string; blocks: { type: string; props: Record<string, unknown> }[] }) => {
    const { page } = createPage(ctx, actor, { title: spec.title, template: spec.template, slug: spec.slug, parentId: spec.parentKey ? ids[spec.parentKey]! : null })
    ids[spec.key] = page.id
    applyPageOps(ctx, actor, page.id, page.draftRevision, [
      ...spec.blocks.map((block) => ({ op: 'add_block' as const, block })),
      { op: 'set_seo' as const, description: spec.description },
    ])
    publishPage(ctx, actor, page.id, { note: 'Demo snapshot' })
  }
  const dated = NEWS.map((post, i) => ({ ...post, date: new Date(built.getTime() - post.daysAgo * DAY), image: newsArt[i % newsArt.length]! }))
  const newsCard = (p: (typeof dated)[number]) => ({ title: p.title, text: `${longDate(p.date)}. ${p.summary}`, image: p.image, link: { label: 'Read the story', href: `/news/${p.slug}` } })

  build({
    key: 'home',
    title: 'Infrastructure that keeps cities moving',
    template: 'home',
    slug: '',
    description: 'Lumenvale Group is a fictional engineering and infrastructure company, built to show what a Skewstone corporate site looks like.',
    blocks: [
      { type: 'Hero', props: { heading: 'Infrastructure that keeps cities moving', subheading: 'Energy, logistics, water and digital networks, designed and run by one team.', image: hero, cta: { label: 'What we do', href: '/services' }, tone: 'primary', mode: 'image', size: 'tall' } },
      { type: 'Stats', props: { heading: 'Lumenvale at a glance', items: [{ value: '14,200', label: 'people across six countries' }, { value: '310', label: 'projects in delivery' }, { value: '31%', label: 'lower operational emissions since 2022' }, { value: '1958', label: 'founded as a bridge works' }] } },
      { type: 'CardGrid', props: { heading: 'Four businesses, one way of working', cards: [
        { title: 'Energy Systems', text: 'Heat networks, grid connections and storage for cities that want to use the energy they already make.', image: energy, link: { label: 'Energy Systems', href: '/services' } },
        { title: 'Smart Logistics', text: 'Rail-connected hubs and electric last-mile fleets that take freight off the road.', image: logistics, link: { label: 'Smart Logistics', href: '/services' } },
        { title: 'Water & Environment', text: 'Treatment works, smart metering and leakage programmes for growing regions.', image: water, link: { label: 'Water & Environment', href: '/services' } },
        { title: 'Digital Infrastructure', text: 'The software and sensors that run it all, built and operated in-house.', image: digital, link: { label: 'Digital Infrastructure', href: '/services' } },
      ] } },
      { type: 'TextAndImage', props: { heading: 'Built to last, run to improve', content: richTextFromParagraphs(['We design, build and then operate what we build, so the people who planned a project are still there when it is running.', 'That loop is how a 1958 bridge works became an infrastructure group trusted by cities in six countries.']), image: people, layout: 'image-left' } },
      { type: 'CardGrid', props: { heading: 'Latest news', cards: dated.slice(0, 3).map(newsCard), background: 'card' } },
      { type: 'CallToAction', props: { heading: 'Planning something big?', text: 'Tell us about your project and a delivery lead will be in touch within two working days.', button: { label: 'Contact us', href: '/contact' }, tone: 'accent' } },
    ],
  })
  build({
    key: 'about',
    title: 'About Lumenvale',
    template: 'standard',
    slug: 'about',
    description: 'Who we are, how we work and the people who lead Lumenvale Group.',
    blocks: [
      { type: 'Hero', props: { heading: 'About Lumenvale', subheading: 'From a riverside bridge works to an infrastructure group in six countries.', image: people, tone: 'primary', mode: 'image', size: 'medium' } },
      { type: 'RichText', props: { content: richTextFromParagraphs(['Lumenvale began in 1958 as a small works building footbridges. Today our four businesses design, build and operate the systems cities depend on.', 'We are owned by our employees and a long-term infrastructure trust, which lets us take the long view on every project.']) } },
      { type: 'Quote', props: { text: 'Our job is to make the things nobody notices work beautifully for fifty years.', attribution: 'Margit Ellstrom, Chief Executive' } },
      { type: 'CardGrid', props: { heading: 'Leadership', cards: [
        { title: 'Margit Ellstrom', text: 'Chief Executive. Joined as a graduate engineer in 1996.' },
        { title: 'Ines Okafor', text: 'Managing Director, Energy Systems.' },
        { title: 'Tomas Reyes', text: 'Managing Director, Smart Logistics.' },
        { title: 'Priya Natarajan', text: 'Chief Digital Officer.' },
      ], background: 'card' } },
    ],
  })
  build({
    key: 'services',
    title: 'What we do',
    template: 'standard',
    slug: 'services',
    description: 'Energy systems, smart logistics, water and environment, and digital infrastructure.',
    blocks: [
      { type: 'Hero', props: { heading: 'What we do', subheading: 'Four businesses that plan, build and run the infrastructure of everyday life.', image: hero, tone: 'primary', mode: 'image', size: 'medium' } },
      { type: 'TextAndImage', props: { heading: 'Energy Systems', content: richTextFromParagraphs(['District heat networks, grid connections, battery storage and the controls that tie them together.']), image: energy, layout: 'image-right' } },
      { type: 'TextAndImage', props: { heading: 'Smart Logistics', content: richTextFromParagraphs(['Rail-connected logistics hubs, electric fleet depots and the slot-booking software that keeps them flowing.']), image: logistics, layout: 'image-left' } },
      { type: 'TextAndImage', props: { heading: 'Water & Environment', content: richTextFromParagraphs(['Treatment works, smart metering and leakage programmes, from first survey to long-term operation.']), image: water, layout: 'image-right' } },
      { type: 'TextAndImage', props: { heading: 'Digital Infrastructure', content: richTextFromParagraphs(['Sensors, data platforms and operations software, built in-house and run around the clock.']), image: digital, layout: 'image-left' } },
      { type: 'CallToAction', props: { heading: 'Talk to a delivery lead', button: { label: 'Contact us', href: '/contact' }, tone: 'accent' } },
    ],
  })
  build({
    key: 'news',
    title: 'News',
    template: 'standard',
    slug: 'news',
    description: 'News and announcements from Lumenvale Group.',
    blocks: [
      { type: 'Hero', props: { heading: 'News', subheading: 'Projects, people and announcements from across Lumenvale.', image: logistics, tone: 'primary', mode: 'image', size: 'short' } },
      { type: 'CardGrid', props: { heading: 'Latest stories', cards: dated.map(newsCard) } },
    ],
  })
  for (const post of dated) {
    build({
      key: `news/${post.slug}`,
      parentKey: 'news',
      title: post.title,
      template: 'standard',
      slug: post.slug,
      description: post.summary,
      blocks: [
        { type: 'Hero', props: { heading: post.title, subheading: `${longDate(post.date)}. ${post.summary}`, image: post.image, tone: 'primary', mode: 'image', size: 'short' } },
        { type: 'RichText', props: { content: richTextFromParagraphs([`Published ${longDate(post.date)}.`, ...post.body]) } },
        { type: 'CallToAction', props: { heading: 'More from Lumenvale', button: { label: 'All news', href: '/news' }, tone: 'accent' } },
      ],
    })
  }
  build({
    key: 'contact',
    title: 'Contact',
    template: 'standard',
    slug: 'contact',
    description: 'Contact Lumenvale Group: offices, press and careers.',
    blocks: [
      { type: 'Hero', props: { heading: 'Contact us', subheading: 'New projects, press, careers or anything else.', image: water, tone: 'primary', mode: 'image', size: 'short' } },
      { type: 'CardGrid', props: { heading: 'Offices', cards: [
        { title: 'Head office', text: '1 Meridian Quay, Lumenvale. hello@lumenvale.example. 01632 960 400.' },
        { title: 'Press office', text: 'press@lumenvale.example. 01632 960 410.' },
        { title: 'Careers', text: 'careers@lumenvale.example. Graduate applications open now.' },
      ] } },
      { type: 'RichText', props: { content: richTextFromParagraphs(['Lumenvale Group is a fictional company made for the Skewstone public demo. These addresses and numbers are reserved for examples and do not reach anyone.']) } },
    ],
  })

  const item = (label: string, key: string) => ({ id: newId('block'), label, target: { type: 'page' as const, pageId: ids[key]! }, children: [] })
  publishPart(ctx, actor, 'main', { schemaVersion: 1, items: [item('Home', 'home'), item('About', 'about'), item('What we do', 'services'), item('News', 'news'), item('Contact', 'contact')] })
  publishPart(ctx, actor, 'header', { schemaVersion: 1, style: 'simple', menuKey: 'main', cta: { label: 'Contact us', target: { type: 'page', pageId: ids.contact! } }, utility: null, appearance: 'light', overHero: true })
  publishPart(ctx, actor, 'footer', {
    schemaVersion: 1,
    text: richTextFromParagraphs(['Lumenvale Group designs, builds and runs energy, logistics, water and digital infrastructure.']),
    contact: { email: 'hello@lumenvale.example', phone: '01632 960 400', address: '1 Meridian Quay, Lumenvale' },
    social: [],
    legalMenuKey: null,
    charityNumber: null,
    appearance: 'dark',
    layout: 'columns',
    tagline: { lead: 'Infrastructure that keeps cities moving', accent: '' },
    contactTitle: 'Head office',
    linksTitle: 'Pages',
    linksMenuKey: 'main',
    legalText: 'A fictional company for the Skewstone public demo. Not a real organisation.',
  })
  publishPart(ctx, actor, 'banner', { schemaVersion: 1, enabled: true, message: 'This is a public Skewstone demo. Lumenvale is fictional.', link: { label: 'Edit this site', target: { type: 'url', url: adminUrl } }, tone: 'info' })
  const brand = getBrand(ctx)
  editBrand(ctx, actor, brand.revision, { ...defaultBrandDoc(), tokens: TOKENS, theme: 'default', logoMediaId: logoUpload.media.id, menuStyle: 'simple' })
  publishBrand(ctx, actor, { note: 'Demo snapshot' })
  await drain(ctx, handlers)
}
