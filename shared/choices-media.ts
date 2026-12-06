// Upload-size choices. Defaults are applied when the limit is read, so a site that never sets them stays on the default.
import { z } from 'zod'

/** Prepared mp4/webm uploads. The builder nginx body limit is the same ceiling (deploy/nginx.conf.template). */
export const VIDEO_MB_DEFAULT = 50
export const VIDEO_MB_CEILING = 500

/** PDF, Office, csv, txt, and an uploaded WOFF2. */
export const DOCUMENT_MB_DEFAULT = 25
export const DOCUMENT_MB_CEILING = 100

const megabytes = (ceiling: number) => z.number().int().min(1).max(ceiling)

export const mediaChoicesSchema = z.object({
  /** Max prepared video upload, in megabytes. */
  maxVideoMb: megabytes(VIDEO_MB_CEILING).optional(),
  /** Max document and uploaded-font size, in megabytes. */
  maxDocumentMb: megabytes(DOCUMENT_MB_CEILING).optional(),
})

export type MediaChoices = z.infer<typeof mediaChoicesSchema>

export interface MediaUploadLimits {
  maxVideoMb: number
  maxDocumentMb: number
  maxVideoBytes: number
  maxDocumentBytes: number
}

/** Defaults fill anything the site has not set. A broken value falls back to the default rather than throwing. */
export function mediaUploadLimits(choices: { maxVideoMb?: number; maxDocumentMb?: number } | null | undefined): MediaUploadLimits {
  const parsed = mediaChoicesSchema.safeParse(choices ?? {})
  const data = parsed.success ? parsed.data : {}
  const maxVideoMb = data.maxVideoMb ?? VIDEO_MB_DEFAULT
  const maxDocumentMb = data.maxDocumentMb ?? DOCUMENT_MB_DEFAULT
  return {
    maxVideoMb,
    maxDocumentMb,
    maxVideoBytes: maxVideoMb * 1024 * 1024,
    maxDocumentBytes: maxDocumentMb * 1024 * 1024,
  }
}
