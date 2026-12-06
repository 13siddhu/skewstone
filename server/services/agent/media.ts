// Media for agents (phase 5): list the library, import a photo from an address, set alt text.
//
// Decided 21 Nov 2026 (Spencer): the media library is open to any token with draft access. No rule or approval is
// needed, because a photo is only on the live site once a published page uses it, and that page goes through the
// normal change rules. Every import and alt-text edit is audited against the token.
//
// Imports are asynchronous: import_media checks the address and queues a job, and returns an import id straight away.
// The agent then calls get_media_import until it says "done" (with the media id) or "failed" (with the reason).
// The job fetches with the same guard as agent alerts (public https only, every redirect hop checked, resolved
// addresses checked before connecting), caps the download at the media size limit, and hands the bytes to the normal
// upload path, which detects the type from the file itself, strips metadata and makes renditions.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { agentTokens, jobs, media, users } from '../../db/schema'
import { audit } from '../audit'
import type { ActingAs, ServiceCtx } from '../context'
import { AppError, notFound } from '../errors'
import { enqueueJob, getJob, type JobHandler } from '../jobs'
import { mediaPublicPath } from '../../../shared/media-files'
import { getMedia, listMedia, looksLikeDocument, looksLikeVideo, looksLikeWoff2, MEDIA_MAX_BYTES, updateMedia, uploadMedia } from '../media'
import { BlockedDestination, checkPublicUrl, defaultResolver, followSafely, readCapped, type Resolver } from '../net-guard'
import type { SignedInAgent } from './tokens'
import { actorFor } from '../multisite/principal'

/** Most imports one token may have waiting or running at once. */
export const MAX_PENDING_IMPORTS = 50

/** Decoded bytes one upload_media call may carry (all files together). Base64 of a 50 MB video would be far larger, so a bigger video is uploaded in the library. */
export const UPLOAD_CALL_MAX_BYTES = 20 * 1024 * 1024

const allowHttpEnv = () => process.env.SITEBUILDER_AGENT_MEDIA_ALLOW_HTTP === '1'

interface ImportPayload {
  tokenId: string
  url: string
  alt: string | null
  decorative: boolean
  filename: string | null
  focal?: FocalPercent | null
}

export interface FocalPercent {
  x: number
  y: number
}

function mediaView(row: typeof media.$inferSelect) {
  return {
    media_id: row.id,
    filename: row.filename,
    kind: row.kind,
    alt: row.alt,
    decorative: row.decorative,
    width: row.width,
    height: row.height,
    status: row.status,
    created_at: row.createdAt,
    focal: row.width && row.height && row.focalX != null && row.focalY != null ? { x: Math.round((row.focalX / row.width) * 1000) / 10, y: Math.round((row.focalY / row.height) * 1000) / 10 } : null,
    use_in_props:
      row.kind === 'document' || row.kind === 'font'
        ? { href: mediaPublicPath(row.id, row.mime) ?? `/media/${row.id}` }
        : row.kind === 'video'
          ? { media: row.id }
          : { media: row.id, alt: row.alt ?? '' },
  }
}

/** Percent from the top-left to stored pixels. Null clears the focal point (back to the centre). */
function focalPixels(row: { width: number | null; height: number | null }, focal: FocalPercent | null) {
  if (focal === null) return { focalX: null, focalY: null }
  if (!row.width || !row.height) throw new AppError('validation_failed', 'This file has no size yet, so it cannot have a focal point. Try again once it has finished processing.', [{ path: 'focal', message: 'No size.' }])
  return { focalX: Math.min(row.width, Math.round((row.width * focal.x) / 100)), focalY: Math.min(row.height, Math.round((row.height * focal.y) / 100)) }
}

export function listMediaFor(ctx: ServiceCtx, input: { search?: string; kind?: 'image' | 'video' | 'document' | 'font'; page: number; page_size: number }) {
  const r = listMedia(ctx, { search: input.search, kind: input.kind, page: input.page, pageSize: input.page_size })
  return {
    media: r.items.map(mediaView),
    page: r.page,
    page_size: r.pageSize,
    total: r.total,
    note: 'To put a photo in a section, use its use_in_props value for the image field (for example Hero.image). A photo without alt text blocks publishing: set it with set_alt_text first.',
  }
}

function pendingImports(ctx: ServiceCtx, tokenId: string): number {
  return (
    ctx.db
      .select({ n: sql<number>`count(*)` })
      .from(jobs)
      .where(and(eq(jobs.siteId, ctx.siteId), eq(jobs.kind, 'agent_media_import'), inArray(jobs.state, ['queued', 'running']), sql`json_extract(${jobs.payload}, '$.tokenId') = ${tokenId}`))
      .get()?.n ?? 0
  )
}

interface ImportItem {
  url: string
  alt?: string
  decorative?: boolean
  filename?: string
  focal?: FocalPercent
}

export function importMediaFor(ctx: ServiceCtx, agent: SignedInAgent, input: Partial<ImportItem> & { items?: ImportItem[]; reason: string }) {
  const many = input.items
  const items: ImportItem[] = many ?? [{ url: input.url!, alt: input.alt, decorative: input.decorative, filename: input.filename, focal: input.focal }]
  // Check every item before queueing any, so a bad one queues nothing.
  const checked = items.map((item, index) => {
    const where = many ? `items.${index}.` : ''
    const url = checkPublicUrl(item.url, { allowHttp: allowHttpEnv(), example: 'https://example.org/photos/dog.jpg' })
    if (!item.decorative && !item.alt) throw new AppError('validation_failed', `${many ? `Photo ${index + 1}: g` : 'G'}ive alt text (what the photo shows, for people who cannot see it), or set decorative: true if it adds nothing.`, [{ path: `${where}alt`, message: 'Required unless decorative.' }])
    return { ...item, url }
  })
  const pending = pendingImports(ctx, agent.token.id)
  if (pending + checked.length > MAX_PENDING_IMPORTS) throw new AppError('rate_limited', `This token can have ${MAX_PENDING_IMPORTS} imports waiting and already has ${pending}. Wait for them with get_media_import, then try again.`)
  const queued = checked.map((item) => {
    const payload: ImportPayload = { tokenId: agent.token.id, url: item.url, alt: item.decorative ? null : (item.alt ?? null), decorative: !!item.decorative, filename: item.filename ?? null, focal: item.focal ?? null }
    const jobId = enqueueJob(ctx, 'agent_media_import', payload as unknown as Record<string, unknown>, { maxAttempts: 2, createdBy: agent.actor.id })
    audit(ctx, agent.actor, 'agent.media.import_queued', { type: 'job', id: jobId }, { tokenId: agent.token.id, host: new URL(item.url).host, reason: input.reason })
    return { url: item.url, import_id: jobId }
  })
  if (many) return { imports: queued, status: 'queued', next_steps: ['Call get_media_import for each import_id in a few seconds. When one says "done" it gives the media_id to use.'] }
  const jobId = queued[0]!.import_id
  return {
    import_id: jobId,
    status: 'queued',
    next_steps: [`Call get_media_import with import_id "${jobId}" in a few seconds. When it says "done" it gives the media_id to use.`],
  }
}

export function getMediaImportFor(ctx: ServiceCtx, agent: SignedInAgent, input: { import_id: string }) {
  const job = getJob(ctx, input.import_id)
  const payload = job?.payload as unknown as ImportPayload | undefined
  if (!job || job.kind !== 'agent_media_import' || payload?.tokenId !== agent.token.id) throw notFound('That import')
  const result = (job.result ?? {}) as { mediaId?: string; duplicate?: boolean; failed?: string; skipped?: string }
  const base = { import_id: job.id, url: payload.url }
  if (job.state === 'queued' || job.state === 'running') return { ...base, status: job.attempts > 0 ? 'retrying' : job.state, last_error: job.lastError, next_steps: ['Wait a few seconds and call get_media_import again.'] }
  if (job.state === 'failed') return { ...base, status: 'failed', error: job.lastError ?? 'The import failed.', next_steps: ['Tell the person the photo could not be fetched and why. They can upload it in the builder instead.'] }
  if (result.failed || result.skipped) return { ...base, status: 'failed', error: result.failed ?? result.skipped, next_steps: ['Tell the person the photo could not be imported and why. Do not retry the same address.'] }
  const row = ctx.db.select().from(media).where(eq(media.id, result.mediaId ?? '')).get()
  if (!row || row.deletedAt) return { ...base, status: 'failed', error: 'The photo was imported but has since been removed from the library.' }
  return { ...base, status: 'done', duplicate: !!result.duplicate, media: mediaView(row), next_steps: ['Use media.use_in_props in a section (add_component or edit_component). The photo is not live until a published page uses it.'] }
}

export function setAltTextFor(ctx: ServiceCtx, agent: SignedInAgent, input: { media_id: string; alt?: string; decorative?: boolean; reason: string }) {
  if (!input.decorative && !input.alt) throw new AppError('validation_failed', 'Give alt text, or set decorative: true.', [{ path: 'alt', message: 'Required unless decorative.' }])
  getMedia(ctx, input.media_id)
  const before = ctx.db.select({ alt: media.alt, decorative: media.decorative }).from(media).where(eq(media.id, input.media_id)).get()
  const row = updateMedia(ctx, agent.actor, input.media_id, input.decorative ? { decorative: true, alt: null } : { decorative: false, alt: input.alt! })
  audit(ctx, agent.actor, 'agent.media.alt_set', { type: 'media', id: row.id }, { tokenId: agent.token.id, before, reason: input.reason })
  return { media: mediaView(row), note: 'Alt text is shared: every page that uses this photo now shows the new text, including live pages after their next publish.' }
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** Upload files sent in the call itself (base64), up to 20 per call. Same path as the builder's upload: type sniffed from the bytes, metadata stripped, renditions queued. */
export async function uploadMediaFor(
  ctx: ServiceCtx,
  agent: SignedInAgent,
  mediaDir: string,
  input: { files: { filename: string; data_base64: string; alt?: string; decorative?: boolean; focal?: FocalPercent }[]; reason: string },
) {
  const decoded = input.files.map((file, index) => {
    const clean = file.data_base64.replace(/\s+/g, '')
    if (!BASE64.test(clean) || clean.length % 4 === 1) throw new AppError('validation_failed', `File ${index + 1} (${file.filename}) is not valid base64. Send the raw bytes base64 encoded, without a data: prefix. Nothing was uploaded.`, [{ path: `files.${index}.data_base64`, message: 'Not base64.' }])
    return Buffer.from(clean, 'base64')
  })
  const total = decoded.reduce((sum, data) => sum + data.length, 0)
  if (total > UPLOAD_CALL_MAX_BYTES) throw new AppError('validation_failed', `These files come to ${(total / 1024 / 1024).toFixed(1)} MB. One call can carry ${UPLOAD_CALL_MAX_BYTES / 1024 / 1024} MB: split them over more calls, or use import_media for files online. Nothing was uploaded.`, [{ path: 'files', message: 'Too big for one call.' }])
  // Sniff before requiring alt, so a document, video or font is not rejected as a photo.
  for (const [index, file] of input.files.entries()) {
    const data = decoded[index]!
    const stored = !!looksLikeVideo(data) || looksLikeWoff2(data) || !!looksLikeDocument(data, file.filename)
    if (!stored && !file.decorative && !file.alt) throw new AppError('validation_failed', `File ${index + 1} (${file.filename}) needs alt text (what the photo shows), or decorative: true. Nothing was uploaded.`, [{ path: `files.${index}.alt`, message: 'Required unless decorative.' }])
  }
  const results = []
  for (const [index, file] of input.files.entries()) {
    try {
      const up = await uploadMedia(ctx, agent.actor, { filename: file.filename, data: decoded[index]!, mediaDir })
      let row = up.media
      const storedFile = row.kind === 'video' || row.kind === 'document' || row.kind === 'font'
      const needsAlt = !up.duplicate || (!row.alt && !row.decorative)
      if (needsAlt && !storedFile) row = updateMedia(ctx, agent.actor, row.id, file.decorative ? { decorative: true, alt: null } : { alt: file.alt ?? null })
      if (file.focal && !storedFile) row = updateMedia(ctx, agent.actor, row.id, focalPixels(row, file.focal))
      audit(ctx, agent.actor, 'agent.media.uploaded', { type: 'media', id: row.id }, { tokenId: agent.token.id, duplicate: up.duplicate, bytes: decoded[index]!.length, reason: input.reason })
      results.push({ filename: file.filename, status: 'done' as const, duplicate: up.duplicate, media: mediaView(row) })
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      results.push({ filename: file.filename, status: 'failed' as const, error: e.message })
    }
  }
  return {
    uploaded: results.filter((r) => r.status === 'done').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
    next_steps: ['Use each media.use_in_props in a section (add_component or edit_component). A photo is not live until a published page uses it. Renditions are made in the background; the page can use the photo straight away.'],
  }
}

export function setMediaFocalPointFor(ctx: ServiceCtx, agent: SignedInAgent, input: { media_id: string; focal: FocalPercent | null; reason: string }) {
  const current = getMedia(ctx, input.media_id).media
  if (current.kind === 'video') throw new AppError('validation_failed', 'A focal point is for photos. This is a video.', [{ path: 'media_id', message: 'Video.' }])
  if (current.kind === 'document' || current.kind === 'font') throw new AppError('validation_failed', 'A focal point is for photos.', [{ path: 'media_id', message: 'Not a photo.' }])
  const before = ctx.db.select({ focalX: media.focalX, focalY: media.focalY }).from(media).where(eq(media.id, input.media_id)).get()
  const row = updateMedia(ctx, agent.actor, input.media_id, focalPixels(current, input.focal))
  audit(ctx, agent.actor, 'agent.media.focal_set', { type: 'media', id: row.id }, { tokenId: agent.token.id, before, reason: input.reason })
  return { media: mediaView(row), note: 'The focal point is shared: every page that shows this photo keeps that point in view when the photo is cropped to fit. Live pages pick it up on their next publish.' }
}

// ---------------------------------------------------------------------------------------------------------------------
// The job

export interface MediaImportDeps {
  fetch?: typeof fetch
  resolve?: Resolver
  /** Tests only: allow private and http addresses. */
  allowPrivate?: boolean
}

function filenameFrom(url: string, given: string | null): string {
  if (given) return given
  const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '')
  return last.slice(0, 120) || 'imported-photo'
}

export function createMediaImportHandler(mediaDir: string | (() => string), deps: MediaImportDeps = {}): JobHandler {
  return {
    async run(ctx, job) {
      const p = job.payload as unknown as ImportPayload
      const tok = ctx.db.select().from(agentTokens).where(eq(agentTokens.id, p.tokenId)).get()
      if (!tok || tok.status !== 'active' || (tok.expiresAt && Date.parse(tok.expiresAt) <= ctx.now().getTime())) return { skipped: 'The token is no longer active, so the import was cancelled.' }
      const owner = ctx.db.select().from(users).where(eq(users.id, tok.ownerUserId)).get()
      if (!owner || owner.status !== 'active') return { skipped: 'The token owner is no longer active, so the import was cancelled.' }
      const ownerActor = actorFor(ctx, owner.id)
      if (!ownerActor) return { skipped: 'The token owner no longer has access to this site, so the import was cancelled.' }
      const actor: ActingAs = { ...ownerActor, agent: { tokenId: tok.id, tokenName: tok.name } }
      const allowPrivate = deps.allowPrivate ?? allowHttpEnv()
      let fetched: Awaited<ReturnType<typeof followSafely>>
      try {
        fetched = await followSafely(p.url, { fetch: deps.fetch ?? fetch, resolve: deps.resolve ?? defaultResolver, allowPrivate, headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/svg+xml;q=0.8', 'user-agent': 'sitebuilder-media-import/1' } })
      } catch (e) {
        // A blocked or invalid destination will not get better by retrying. Network errors are retried by the queue.
        if (e instanceof BlockedDestination || e instanceof AppError) return { failed: e.message }
        throw e
      }
      const { res, finalUrl } = fetched
      if (res.status === 404 || res.status === 403 || res.status === 401 || res.status === 410) return { failed: `The address answered ${res.status}. Check it opens in a browser without signing in.` }
      if (!res.ok) throw new Error(`The address answered ${res.status}.`)
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
      if (type && !type.startsWith('image/') && type !== 'application/octet-stream') return { failed: `That address is not a photo (it is ${type}). Give the address of the image file itself, not the page it is on.` }
      let data: Buffer
      try {
        data = await readCapped(res, MEDIA_MAX_BYTES)
      } catch (e) {
        return { failed: (e as Error).message }
      }
      try {
        const dir = typeof mediaDir === 'function' ? mediaDir() : mediaDir
        const up = await uploadMedia(ctx, actor, { filename: filenameFrom(finalUrl, p.filename), data, mediaDir: dir })
        if (up.media.kind === 'video') return { failed: 'That address is a video. Only photos can be imported by address.' }
        if (up.media.kind === 'document' || up.media.kind === 'font') return { failed: 'That address is not a photo. Only photos can be imported by address.' }
        const needsAlt = !up.duplicate || (!up.media.alt && !up.media.decorative)
        if (needsAlt) updateMedia(ctx, actor, up.media.id, p.decorative ? { decorative: true, alt: null } : { alt: p.alt })
        if (p.focal) updateMedia(ctx, actor, up.media.id, focalPixels(up.media, p.focal))
        audit(ctx, actor, 'agent.media.imported', { type: 'media', id: up.media.id }, { tokenId: tok.id, host: new URL(finalUrl).host, duplicate: up.duplicate })
        return { mediaId: up.media.id, duplicate: up.duplicate }
      } catch (e) {
        if (e instanceof AppError) return { failed: e.message }
        throw e
      }
    },
  }
}
