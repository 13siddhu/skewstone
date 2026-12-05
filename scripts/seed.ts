// Seed a local install: site, first admin, starter page types, site parts, a sample embed and page.
// Safe to run twice. Usage: npm run seed
//   SITEBUILDER_DB_PATH   database file (default .data/sitebuilder.db)
//   SEED_SITE_NAME        site name (default "Example charity")
//   SEED_ADMIN_EMAIL      first admin's email (default admin@example.org)
//   SEED_ADMIN_PASSWORD   first admin's password; if unset a random one is printed once
//   SEED_SAMPLE_PAGES     set to 1 to also add the Winter appeal demo page
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { actorFor } from '../server/services/multisite/principal'
import { openSiteWithInstall } from '../server/services/install-db'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { pages, siteParts, templates, users } from '../server/db/schema'
import { createUser } from '../server/services/auth'
import type { ActingAs, ServiceCtx } from '../server/services/context'
import { applyPageOps, createPage } from '../server/services/pages'
import { STARTER_TEMPLATES } from '../server/services/seed-data'
import { createEmbed, createSite, listEmbeds } from '../server/services/site'
import { siteIdOfFile } from '../server/services/site-runtime'
import { createSitePart, publishUntouchedStarterPart } from '../server/services/site-parts'
import { createTemplate } from '../server/services/templates'
import { CallToAction, Hero, Quote } from '../shared/blocks/library'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { richTextFromParagraphs } from '../shared/richtext'

const path = process.env.SITEBUILDER_DB_PATH ?? '.data/sitebuilder.db'
if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
const { db, sqlite } = openSiteWithInstall(path, loadMigrationsFromDir())
const registry = createDefaultRegistry()
const now = () => new Date()
const log = (msg: string) => console.log(`seed: ${msg}`)

const siteId = siteIdOfFile(db) ?? createSite({ db, registry, now }, { name: process.env.SEED_SITE_NAME ?? 'Example charity' })
const ctx: ServiceCtx = { db, siteId, registry, now }

const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@example.org').toLowerCase()
let admin = db.select().from(users).where(eq(users.email, email)).get()
if (!admin) {
  const password = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(12).toString('base64url')
  admin = createUser(ctx, { email, name: 'Admin', role: 'admin', isOperator: true, password }).user
  log(`created admin ${email}`)
  if (!process.env.SEED_ADMIN_PASSWORD) log(`generated password (shown once, change it after signing in): ${password}`)
} else log(`admin ${email} already exists`)
const actor: ActingAs = actorFor(ctx, admin.id)!

const haveTemplates = new Set(db.select({ key: templates.key }).from(templates).all().map((t) => t.key))
for (const [key, rules] of Object.entries(STARTER_TEMPLATES)) {
  if (!haveTemplates.has(key)) {
    createTemplate(ctx, key, rules, admin.id)
    log(`added page type ${key}`)
  }
}

const haveParts = new Map(db.select({ key: siteParts.key, id: siteParts.id }).from(siteParts).all().map((p) => [p.key, p.id]))
// The starter header, menu and footer are live from the start, so the first page published has them (Spencer, 21 Nov 2026).
const STARTER_PARTS = [['header', 'header', 'Header', true], ['footer', 'footer', 'Footer', true], ['menu', 'main', 'Main menu', true], ['banner', 'banner', 'Banner', false]] as const
for (const [kind, key, label, live] of STARTER_PARTS) {
  const existing = haveParts.get(key)
  if (!existing) {
    createSitePart(ctx, kind, key, label, actor, { live })
    log(`added site part ${label}${live ? ' (live)' : ''}`)
  } else if (live && publishUntouchedStarterPart(ctx, existing)) {
    log(`made the untouched starter ${label} live`)
  }
}

// A fresh install starts with a draft home page (slug "" is /), not a stray "About us" (gap list G9, 2 Dec 2026).
// It is a draft with no sections: the first person or agent fills it and publishes. Existing sites are left alone.
if (!db.select({ id: pages.id }).from(pages).where(eq(pages.slug, '')).get()) {
  createPage(ctx, actor, { title: 'Home', template: 'home', slug: '' })
  log('added draft Home page')
}

// The sample donation form is sample content, so it comes with the other samples only.
if (process.env.SEED_SAMPLE_PAGES === '1' && !listEmbeds(ctx).some((e) => e.provider === 'virtuous')) {
  createEmbed(ctx, actor, { provider: 'virtuous', name: 'Example donation form', config: { formId: 'example-form' } })
  log('added sample Virtuous embed')
}
if (process.env.SEED_SAMPLE_PAGES === '1' && !db.select({ id: pages.id }).from(pages).where(eq(pages.slug, 'winter-appeal')).get()) {
  const { page } = createPage(ctx, actor, { title: 'Winter appeal', template: 'campaign', slug: 'winter-appeal' })
  applyPageOps(ctx, actor, page.id, page.draftRevision, [
    { op: 'add_block', block: { type: 'Hero', props: { ...Hero.sample, heading: 'Keep them warm this winter', subheading: 'Your gift pays for blankets, food and treatment.' } } },
    { op: 'add_block', block: { type: 'RichText', props: { content: richTextFromParagraphs(['Every night this winter, injured street animals need a warm, safe place to recover. A gift of any size helps us keep the hospital open.']) } } },
    { op: 'add_block', block: { type: 'Quote', props: { ...Quote.sample } } },
    { op: 'add_block', block: { type: 'CallToAction', props: { ...CallToAction.sample } } },
  ])
  log('added sample page Winter appeal')
}


sqlite.close()
log(`done (${path})`)
