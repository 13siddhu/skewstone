import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { auditEvents, jobs, notifications, pages, releases, reviews } from '../server/db/schema'
import { cancelAiSession, runTool, startAiSession } from '../server/services/ai'
import { checkLogin, createSession, getSessionUser, requestPasswordReset, resetPassword, createUser, acceptInvite } from '../server/services/auth'
import { createEmailHandler, outboxMailer } from '../server/services/email'
import { AppError } from '../server/services/errors'
import { enqueueJob, getJob, runJobsOnce } from '../server/services/jobs'
import { acceptMemory, addMemory, deleteMemory, listMemory } from '../server/services/memory'
import { applyPageOps, binPage, createPage, getPage, listBin, restoreFromBin } from '../server/services/pages'
import { createPublishHandler } from '../server/services/publish'
import { createRedirect, deleteRedirect, listRedirects } from '../server/services/redirects'
import { getSettings, updateSettings } from '../server/services/settings'
import { systemStatus } from '../server/services/system'
import { setup } from './helpers'
import { publishPage } from '../server/services/publish-now'

function code(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    if (e instanceof AppError) return e.code
    throw e
  }
  return 'ok'
}

describe('settings', () => {
  it('reads defaults, merges patches, validates ids, and is admin only', async () => {
    const s = setup()
    expect(getSettings(s.ctx).settings.workflow).toEqual({})
    expect(getSettings(s.ctx).secretsSet).toEqual({ ai_api_key: false, cloudflare_token: false, google_oauth_client_secret: false })
    const next = updateSettings(s.ctx, s.admin, { name: 'Animal rescue', tracking: { ga4: 'G-ABC123XYZ' } })
    expect(next.name).toBe('Animal rescue')
    expect(next.settings.tracking).toEqual({ ga4: 'G-ABC123XYZ', gtm: null, plausible: null, cookiebot: null })
    updateSettings(s.ctx, s.admin, { tracking: { plausible: 'example.org' } })
    expect(getSettings(s.ctx).settings.tracking.ga4).toBe('G-ABC123XYZ')
    expect(code(() => updateSettings(s.ctx, s.editor, { workflow: { selfApproval: true } }))).toBe('forbidden')
  })

  it('stores a sanitised robots.txt and rejects HTML', () => {
    const s = setup()
    const next = updateSettings(s.ctx, s.admin, { seo: { robotsTxt: 'user-agent: *\ndisallow: /drafts\n' } })
    expect(next.settings.seo.robotsTxt).toContain('Disallow: /drafts')
    expect(code(() => updateSettings(s.ctx, s.admin, { seo: { robotsTxt: 'User-agent: *\nDisallow: /<script>' } }))).toBe('validation_failed')
    const cleared = updateSettings(s.ctx, s.admin, { seo: { robotsTxt: '' } })
    expect(cleared.settings.seo.robotsTxt).toBeNull()
    s.sqlite.close()
  })

  it('ignores a stored or patched selfApproval flag', async () => {
    const s = setup()
    const next = updateSettings(s.ctx, s.admin, { workflow: { selfApproval: true } })
    expect(next.settings.workflow).toEqual({})
    expect(getSettings(s.ctx).settings.workflow).toEqual({})
    const { page } = createPage(s.ctx, s.admin2, { title: 'Contact', template: 'standard' })
    applyPageOps(s.ctx, s.admin2, page.id, 0, [{ op: 'set_seo', description: 'How to reach us' }])
    const { reviewId } = publishPage(s.ctx, s.admin2, page.id)
    expect(reviewId).toBeTruthy()
    expect(s.ctx.db.select().from((await import('../server/db/schema')).pages).all().find((p) => p.id === page.id)?.workflowState).toBe('approved')
  })

  it('does not rebuild when nothing is live', () => {
    const s = setup()
    const saved = updateSettings(s.ctx, s.admin, { name: 'Animal rescue', primaryDomain: 'example.org', tracking: { ga4: 'G-ABC123XYZ' }, seo: { allowIndexing: false } })
    expect(saved.rebuilding).toBe(false)
    expect(settingsRebuildJobs(s)).toEqual([])
    s.sqlite.close()
  })

  it('queues one settings rebuild for a live site, and ignores mail, AI, workflow and embed providers', async () => {
    const s = setup()
    await publishOnePage(s)
    expect(updateSettings(s.ctx, s.admin, { name: 'Test charity', primaryDomain: null, titlePattern: '{page} | {site}' }).rebuilding).toBe(false)
    expect(updateSettings(s.ctx, s.admin, { workflow: { selfApproval: true } }).rebuilding).toBe(false)
    expect(updateSettings(s.ctx, s.admin, { allowedEmbedProviders: ['youtube'] }).rebuilding).toBe(false)
    expect(updateSettings(s.ctx, s.admin, { ai: { enabled: true } }).rebuilding).toBe(false)
    expect(updateSettings(s.ctx, s.admin, { mail: { from: 'noreply@example.org' } }).rebuilding).toBe(false)
    expect(settingsRebuildJobs(s)).toEqual([])

    const fields: Parameters<typeof updateSettings>[2][] = [
      { name: 'Animal rescue' },
      { primaryDomain: 'example.org' },
      { titlePattern: '{page} - {site}' },
      { seo: { allowIndexing: false } },
      { seo: { robotsTxt: 'User-agent: *\nDisallow: /private\n' } },
      { seo: { defaultSocialImage: 'med_00000000000000000000000001' } },
      { tracking: { ga4: 'G-ABC123XYZ' } },
    ]
    for (const patch of fields) {
      const saved = updateSettings(s.ctx, s.admin, patch)
      expect(saved.rebuilding, JSON.stringify(patch)).toBe(true)
      const queued = settingsRebuildJobs(s).filter((job) => job.state === 'queued')
      expect(queued, JSON.stringify(patch)).toHaveLength(1)
      expect(queued[0]!.payload).toEqual({ rebuild: 'settings' })
      expect(queued[0]!.createdBy).toBe(s.admin.id)
      s.ctx.db.update(jobs).set({ state: 'done' }).where(eq(jobs.id, queued[0]!.id)).run()
    }

    const again = updateSettings(s.ctx, s.admin, { tracking: { plausible: 'example.org' } })
    expect(again.rebuilding).toBe(true)
    const second = updateSettings(s.ctx, s.admin, { tracking: { gtm: 'GTM-ABC1234' } })
    expect(second.rebuilding).toBe(false)
    expect(second.settings.tracking.gtm).toBe('GTM-ABC1234')
    const queued = settingsRebuildJobs(s).filter((job) => job.state === 'queued')
    expect(queued).toHaveLength(1)

    s.ctx.db.update(jobs).set({ state: 'running' }).where(eq(jobs.id, queued[0]!.id)).run()
    const whileRunning = updateSettings(s.ctx, s.admin, { tracking: { cookiebot: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } })
    expect(whileRunning.rebuilding).toBe(true)
    const all = settingsRebuildJobs(s)
    expect(all.filter((job) => job.state === 'running')).toHaveLength(1)
    expect(all.filter((job) => job.state === 'queued')).toHaveLength(1)
    s.sqlite.close()
  })

  it('a settings rebuild with no live release finishes without publishing', async () => {
    const s = setup()
    const jobId = enqueueJob(s.ctx, 'publish', { rebuild: 'settings' }, { createdBy: s.admin.id })
    await runJobsOnce(s.ctx, { publish: createPublishHandler() })
    expect(getJob(s.ctx, jobId)?.state).toBe('done')
    expect(s.ctx.db.select().from(releases).all()).toHaveLength(0)
    expect(s.ctx.db.select().from(auditEvents).all().some((event) => event.action === 'site.rebuilt')).toBe(false)
    s.sqlite.close()
  })

  it('a failed settings rebuild tells admins and does not rewind a review or a page', () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'About', template: 'standard' })
    applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'set_seo', description: 'About the charity' }])
    const { reviewId } = publishPage(s.ctx, s.admin, page.id)
    const jobId = enqueueJob(s.ctx, 'publish', { rebuild: 'settings' }, { createdBy: s.admin.id })
    const job = getJob(s.ctx, jobId)!
    createPublishHandler().onFinalFailure!(s.ctx, job, new Error('disk full'))
    expect(s.ctx.db.select().from(reviews).where(eq(reviews.id, reviewId)).get()?.state).toBe('approved')
    expect(s.ctx.db.select().from(pages).where(eq(pages.id, page.id)).get()?.workflowState).toBe('approved')
    const notes = s.ctx.db.select().from(notifications).all().filter((note) => note.kind === 'publish_failed')
    expect(notes.map((note) => note.userId).sort()).toEqual([s.admin.id, s.admin2.id].sort())
    expect(notes[0]!.message).toBe('Publishing failed: disk full')
    expect(s.ctx.db.select().from(auditEvents).all().some((event) => event.action === 'publish.failed')).toBe(true)
    s.sqlite.close()
  })
})

function settingsRebuildJobs(s: ReturnType<typeof setup>) {
  return s.ctx.db
    .select()
    .from(jobs)
    .all()
    .filter((job) => job.kind === 'publish' && (job.payload as { rebuild?: string }).rebuild === 'settings')
}

async function publishOnePage(s: ReturnType<typeof setup>) {
  const { page } = createPage(s.ctx, s.editor, { title: 'About', template: 'standard' })
  applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'set_seo', description: 'About the charity' }])
  const submitted = publishPage(s.ctx, s.admin2, page.id)
  await runJobsOnce(s.ctx, { publish: createPublishHandler(), purge_cache: { run: () => ({}) }, send_email: { run: () => ({}) } })
  return page
}

describe('redirects', () => {
  it('normalises paths and refuses loops, duplicates and live addresses', async () => {
    const s = setup()
    expect(createRedirect(s.ctx, s.admin2, { fromPath: '/old-page/', toPath: '/new-page' }).fromPath).toBe('/old-page')
    expect(code(() => createRedirect(s.ctx, s.admin2, { fromPath: '/old-page', toPath: '/x' }))).toBe('validation_failed')
    expect(code(() => createRedirect(s.ctx, s.admin2, { fromPath: '/new-page', toPath: '/old-page' }))).toBe('validation_failed')
    expect(code(() => createRedirect(s.ctx, s.admin2, { fromPath: '/a', toPath: 'javascript:alert(1)' }))).toBe('validation_failed')
    expect(code(() => createRedirect(s.ctx, s.admin2, { fromPath: '/a/../b', toPath: '/c' }))).toBe('validation_failed')
    expect(createRedirect(s.ctx, s.admin2, { fromPath: '/donate-now', toPath: 'https://example.org/give', statusCode: 302 }).statusCode).toBe(302)
    expect(code(() => createRedirect(s.ctx, s.editor, { fromPath: '/b', toPath: '/c' }))).toBe('forbidden')

    // A page published at a redirected address removes the redirect.
    const { page } = createPage(s.ctx, s.editor, { title: 'New page', template: 'standard', slug: 'old-page' })
    applyPageOps(s.ctx, s.editor, page.id, 0, [{ op: 'set_seo', description: 'Back again' }])
    const { reviewId, versionId } = publishPage(s.ctx, s.admin2, page.id)
    await runJobsOnce(s.ctx, { publish: createPublishHandler(), purge_cache: { run: () => ({}) }, send_email: { run: () => ({}) } })
    expect(listRedirects(s.ctx).map((r) => r.fromPath)).not.toContain('/old-page')
    expect(code(() => createRedirect(s.ctx, s.admin2, { fromPath: '/old-page', toPath: '/x' }))).toBe('validation_failed')
    const id = listRedirects(s.ctx)[0]!.id
    deleteRedirect(s.ctx, s.admin2, id)
    expect(listRedirects(s.ctx)).toHaveLength(0)
  })

  it('encodes a dollar in an external target and rejects characters that break nginx', () => {
    const s = setup()
    const message = 'Redirect targets cannot include spaces, line breaks, quotes, braces, semicolons or backslashes.'
    expect(createRedirect(s.ctx, s.admin2, { fromPath: '/give', toPath: 'https://x.org/?q=$foo' }).toPath).toBe('https://x.org/?q=%24foo')
    expect(createRedirect(s.ctx, s.admin2, { fromPath: '/give-encoded', toPath: 'https://x.org/?q=%24foo$bar' }).toPath).toBe('https://x.org/?q=%24foo%24bar')
    expect(createRedirect(s.ctx, s.admin2, { fromPath: '/old$', toPath: '/new$place' })).toMatchObject({ fromPath: '/old$', toPath: '/new$place' })

    const bad = [
      'https://x.org/a b',
      'https://x.org/a\nb',
      'https://x.org/\u0001',
      'https://x.org/{id}',
      'https://x.org/a;b',
      'https://x.org/?q="x"',
      "https://x.org/?q='x'",
      'https://x.org/a\\b',
      '/old page',
      '/line\nbreak',
      '/old{page}',
      '/old;page',
      '/say"hi',
      "/say'hi",
      '/a\\b',
    ]
    bad.forEach((toPath, i) => {
      let err: unknown
      try {
        createRedirect(s.ctx, s.admin2, { fromPath: `/bad-${i}`, toPath })
      } catch (e) {
        err = e
      }
      expect(err, toPath).toBeInstanceOf(AppError)
      const app = err as AppError
      expect(app.code).toBe('validation_failed')
      expect(app.fields).toEqual([{ path: 'toPath', message }])
    })
    expect(listRedirects(s.ctx).map((r) => r.toPath).sort()).toEqual(
      ['https://x.org/?q=%24foo', 'https://x.org/?q=%24foo%24bar', '/new$place'].sort(),
    )
    s.sqlite.close()
  })
})

describe('memory', () => {
  it('site memory is admin-edited and readable by all; user memory is private', async () => {
    const s = setup()
    const site = addMemory(s.ctx, s.admin, { scope: 'site', text: "Always say 'rescue', never 'shelter'." })
    expect(code(() => addMemory(s.ctx, s.editor, { scope: 'site', text: 'x' }))).toBe('forbidden')
    const mine = addMemory(s.ctx, s.editor, { scope: 'user', text: 'Keep my headlines short.' })
    expect(listMemory(s.ctx, s.editor).map((m) => m.id).sort()).toEqual([site.id, mine.id].sort())
    expect(listMemory(s.ctx, s.editor2).map((m) => m.id)).toEqual([site.id])
    expect(code(() => deleteMemory(s.ctx, s.editor2, mine.id))).toBe('not_found')
    expect(code(() => deleteMemory(s.ctx, s.editor, site.id))).toBe('forbidden')
    deleteMemory(s.ctx, s.editor, mine.id)
  })

  it('has no AI-specific gate: the assistant saves memory with the person\'s own rights', async () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'News', template: 'standard' })
    const session = startAiSession(s.ctx, s.editor, { taskType: 'page_edit', targetId: page.id })
    const r = await runTool(s.ctx, s.editor, session.id, 'remember', { scope: 'user', text: 'I write news posts.' })
    expect(r.ok).toBe(true)
    const id = (r as { result: { memoryId: string } }).result.memoryId
    expect(listMemory(s.ctx, s.editor).find((m) => m.id === id)?.state).toBe('active')
    // The service holds no AI gate: an AI session acting for the person may add and delete, like the person.
    const added = addMemory(s.ctx, { ...s.editor, aiSessionId: session.id }, { scope: 'user', text: 'second note' })
    expect(added.state).toBe('active')
    deleteMemory(s.ctx, { ...s.editor, aiSessionId: session.id }, added.id)
    // Site memory still needs an admin's right, whoever acts.
    const refused = await runTool(s.ctx, s.editor, session.id, 'remember', { scope: 'site', text: 'We were founded in 1998.' })
    expect(refused.ok).toBe(false)
    const siteAdd = addMemory(s.ctx, s.admin, { scope: 'site', text: 'We were founded in 1998.' })
    expect(siteAdd.state).toBe('active')
  })
})

describe('bin', () => {
  it('restores a page, moving it if its address was taken', async () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'Events', template: 'standard' })
    binPage(s.ctx, s.editor, page.id)
    expect(listBin(s.ctx).map((p) => p.id)).toEqual([page.id])
    expect(code(() => getPage(s.ctx, page.id))).toBe('not_found')
    createPage(s.ctx, s.editor, { title: 'Events', template: 'standard' })
    expect(code(() => restoreFromBin(s.ctx, { id: 'usr_nobody', role: 'none', isOperator: false }, page.id))).toBe('forbidden')
    const r = restoreFromBin(s.ctx, s.editor, page.id)
    expect(r.moved).toBe(true)
    expect(r.page.path).toBe('/events-restored')
    expect(getPage(s.ctx, page.id).page.deletedAt).toBeNull()
    expect(code(() => restoreFromBin(s.ctx, s.admin2, page.id))).toBe('not_found')
  })
})

describe('AI session cancel', () => {
  it('ends the session and stops further tool calls', async () => {
    const s = setup()
    const { page } = createPage(s.ctx, s.editor, { title: 'Volunteer', template: 'standard' })
    const session = startAiSession(s.ctx, s.editor, { taskType: 'page_edit', targetId: page.id })
    expect((await runTool(s.ctx, s.editor, session.id, 'set_seo', { description: 'Help us' })).ok).toBe(true)
    expect(code(() => cancelAiSession(s.ctx, s.editor2, session.id))).toBe('not_found')
    expect(cancelAiSession(s.ctx, s.editor, session.id).state).toBe('ended')
    expect((await runTool(s.ctx, s.editor, session.id, 'set_seo', { description: 'Again' })).ok).toBe(false)
  })
})

describe('password reset and email', () => {
  it('mints links at send time and resets the password, ending sessions', async () => {
    const s = setup()
    const dir = mkdtempSync(join(tmpdir(), 'sb-outbox-'))
    const handlers = { send_email: createEmailHandler({ mailer: outboxMailer(dir), baseUrl: 'https://builder.example.org' }) }
    const { token: session } = createSession(s.ctx, s.editor.id)
    requestPasswordReset(s.ctx, 'ASHA@example.org')
    requestPasswordReset(s.ctx, 'nobody@example.org')
    const queued = s.ctx.db.select().from(jobs).where(eq(jobs.kind, 'send_email')).all()
    expect(queued).toHaveLength(1)
    expect(JSON.stringify(queued[0]!.payload)).not.toMatch(/token/i)
    await runJobsOnce(s.ctx, handlers)
    const files = readdirSync(dir)
    expect(files).toHaveLength(1)
    const mail = JSON.parse(readFileSync(join(dir, files[0]!), 'utf8')) as { to: string; text: string }
    expect(mail.to).toBe('asha@example.org')
    const token = /#token=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!
    resetPassword(s.ctx, token, 'a-brand-new-long-password')
    expect(checkLogin(s.ctx, 'asha@example.org', 'a-brand-new-long-password')?.id).toBe(s.editor.id)
    expect(getSessionUser(s.ctx, session)).toBeNull()
    expect(code(() => resetPassword(s.ctx, token, 'another-long-password-1'))).toBe('validation_failed')
  })

  it('invite emails carry a working link and skip quietly without a mailer', async () => {
    const s = setup()
    const dir = mkdtempSync(join(tmpdir(), 'sb-outbox-'))
    createUser(s.ctx, { email: 'new@example.org', name: 'New', role: 'editor' })
    const { enqueueJob } = await import('../server/services/jobs')
    const user = s.ctx.db.select().from((await import('../server/db/schema')).users).all().find((u) => u.email === 'new@example.org')!
    enqueueJob(s.ctx, 'send_email', { kind: 'invite', userId: user.id })
    await runJobsOnce(s.ctx, { send_email: createEmailHandler({ mailer: null, baseUrl: 'x' }) })
    expect(readdirSync(dir)).toHaveLength(0)
    enqueueJob(s.ctx, 'send_email', { kind: 'invite', userId: user.id })
    await runJobsOnce(s.ctx, { send_email: createEmailHandler({ mailer: outboxMailer(dir), baseUrl: 'https://b.example.org' }) })
    const mail = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')) as { text: string }
    const token = /#token=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!
    expect(acceptInvite(s.ctx, token, 'New Person', 'a-long-new-password').status).toBe('active')
  })
})

describe('system status', () => {
  it('reports the queue and last release', async () => {
    const s = setup()
    const status = systemStatus(s.ctx, { version: '0.0.0', dbPath: ':memory:', dataDir: tmpdir() })
    expect(status.version).toBe('0.0.0')
    expect(status.lastRelease).toBeNull()
    expect(status.disk?.totalBytes).toBeGreaterThan(0)
    expect(s.ctx.db.select().from(pages).all()).toHaveLength(0)
  })
})
