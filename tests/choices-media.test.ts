import { describe, expect, it } from 'vitest'
import { DOCUMENT_MB_CEILING, DOCUMENT_MB_DEFAULT, VIDEO_MB_CEILING, VIDEO_MB_DEFAULT, mediaChoicesSchema, mediaUploadLimits } from '../shared/choices-media'
import { mergeSettings, readSettings, settingsPatchSchema } from '../shared/settings'

describe('media upload choices', () => {
  it('uses the defaults when the key is absent and drops a value past the ceiling', () => {
    expect(mediaUploadLimits(undefined)).toMatchObject({ maxVideoMb: VIDEO_MB_DEFAULT, maxDocumentMb: DOCUMENT_MB_DEFAULT, maxVideoBytes: 50 * 1024 * 1024, maxDocumentBytes: 25 * 1024 * 1024 })
    expect(mediaUploadLimits(readSettings({}).choices).maxVideoMb).toBe(50)
    expect(mediaChoicesSchema.safeParse({ maxVideoMb: 0 }).success).toBe(false)
    expect(mediaChoicesSchema.safeParse({ maxVideoMb: VIDEO_MB_CEILING + 1 }).success).toBe(false)
    expect(mediaChoicesSchema.safeParse({ maxDocumentMb: DOCUMENT_MB_CEILING + 1 }).success).toBe(false)
    expect(mediaChoicesSchema.safeParse({ maxVideoMb: VIDEO_MB_CEILING, maxDocumentMb: DOCUMENT_MB_CEILING }).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ choices: { maxVideoMb: 501 } }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ choices: { maxDocumentMb: 101 } }).success).toBe(false)
    expect(readSettings({ choices: { maxVideoMb: 900 } }).choices).toBeUndefined()
  })

  it('merges one choices field and keeps the other', () => {
    const current = readSettings({ choices: { maxDocumentMb: 10 } })
    const patch = settingsPatchSchema.parse({ choices: { maxVideoMb: 80 } })
    const next = mergeSettings(current, patch)
    expect(next.choices).toEqual({ maxDocumentMb: 10, maxVideoMb: 80 })
    expect(next.titlePattern).toBe(current.titlePattern)
  })
})
