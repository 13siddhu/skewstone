// Hosted font files (shared/fonts.ts) for the builder's previews. Published sites get their own copy in /fonts/.
import { createError, defineEventHandler, getRouterParam, setResponseHeader } from 'h3'
import { HOSTED_FONT_DATA } from '../../services/fonts-data'

export default defineEventHandler((event) => {
  const file = getRouterParam(event, 'file') ?? ''
  const data = /^[a-z0-9-]+\.woff2$/.test(file) ? HOSTED_FONT_DATA[file] : undefined
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  setResponseHeader(event, 'content-type', 'font/woff2')
  setResponseHeader(event, 'cache-control', 'public, max-age=31536000, immutable')
  return Buffer.from(data, 'base64')
})
