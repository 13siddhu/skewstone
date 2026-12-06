import { createReadStream, existsSync } from 'node:fs'
import { join } from 'node:path'
import { sendStream, setResponseHeader } from 'h3'
import { notFound } from '../../../../../services/errors'
import { getMedia, mediaPaths } from '../../../../../services/media'
import { defineApi, param, requireCan } from '../../../../../utils/api'
import { mediaDir } from '../../../../../utils/state'
import { servedFileType } from '../../../../../../shared/media-files'
import { SVG_CSP } from '../../../../../../shared/svg-sanitize'

// Renditions for previews inside the builder (signed-in users only). The public site serves its own copies.
export default defineApi((event, ctx) => {
  requireCan(event, 'page.read')
  const id = param(event, 'id')
  const name = param(event, 'name')
  const { renditions, crops } = getMedia(ctx, id)
  if (![...renditions, ...crops.flatMap((c) => c.renditions)].includes(name)) throw notFound('That file')
  const file = join(mediaPaths(mediaDir(ctx)).renditions, name)
  if (!existsSync(file)) throw notFound('That file')
  const served = servedFileType(name)
  // Unknown rendition names stay image/webp, which is what image previews already were.
  setResponseHeader(event, 'content-type', served?.mime ?? 'image/webp')
  setResponseHeader(event, 'cache-control', 'private, max-age=86400')
  setResponseHeader(event, 'x-content-type-options', 'nosniff')
  if (served?.attachment) setResponseHeader(event, 'content-disposition', 'attachment')
  if (name.endsWith('.svg')) setResponseHeader(event, 'content-security-policy', SVG_CSP)
  return sendStream(event, createReadStream(file))
})
