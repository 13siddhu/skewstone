// Documents and uploaded fonts served from /media/. Images and video keep their own maps in the media service.
// A document is a download (Content-Disposition: attachment). A font is not, so @font-face can use it.

export const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'csv', 'txt'] as const
export type DocumentExtension = (typeof DOCUMENT_EXTENSIONS)[number]

export interface ServedFile {
  ext: string
  mime: string
  kind: 'document' | 'font'
}

export const SERVED_FILES: Record<string, ServedFile> = {
  pdf: { ext: 'pdf', mime: 'application/pdf', kind: 'document' },
  docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'document' },
  xlsx: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'document' },
  pptx: { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'document' },
  odt: { ext: 'odt', mime: 'application/vnd.oasis.opendocument.text', kind: 'document' },
  csv: { ext: 'csv', mime: 'text/csv', kind: 'document' },
  txt: { ext: 'txt', mime: 'text/plain', kind: 'document' },
  woff2: { ext: 'woff2', mime: 'font/woff2', kind: 'font' },
}

const BY_MIME = new Map(Object.values(SERVED_FILES).map((file) => [file.mime, file]))

/** Public path of a document or font, the address a button or a rich-text link stores. */
export function mediaPublicPath(id: string, mime: string): string | null {
  const file = BY_MIME.get(mime)
  return file ? `/media/${id}.${file.ext}` : null
}

/** @font-face in site CSS may point only at an uploaded WOFF2. */
export const FONT_MEDIA_URL = /^\/media\/med_[0-9A-Z]{26}\.woff2$/

export interface ServedType {
  mime: string
  /** Documents download. Fonts, images and video are left for the browser to use. */
  attachment: boolean
}

const IMAGE_AND_VIDEO: Record<string, string> = {
  svg: 'image/svg+xml',
  avif: 'image/avif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
}

/** MIME and download flag for a file name under /media/. Null when the extension is not one we serve. */
export function servedFileType(name: string): ServedType | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  if (!ext) return null
  const image = IMAGE_AND_VIDEO[ext]
  if (image) return { mime: image, attachment: false }
  const file = SERVED_FILES[ext]
  if (!file) return null
  return { mime: file.mime, attachment: file.kind === 'document' }
}
