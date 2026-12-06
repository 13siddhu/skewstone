// Pack the text files an agent sends into a plugin archive. install_plugin hands the archive to the same installer the
// Settings, Plugins upload uses, as the token's owner. (Until 2 Dec 2026 an agent could only propose a package for a
// person to approve. Old pending proposals can still be approved or rejected; nothing creates new ones.)
import { ArchiveError, writeTarGz } from '../../../shared/plugins/archive'
import { AppError } from '../errors'

const TEXT_ONLY = 'The agent tool accepts text files only (json, html, css, svg, js). Upload a package with other files from Settings, Plugins.'
const MAX_BYTES = 512 * 1024
const MAX_FILES = 32
const TEXT_EXT = /\.(json|html|css|svg|js)$/

export function packFiles(files: Record<string, string>): Buffer {
  const entries = Object.entries(files)
  if (entries.length > MAX_FILES) {
    throw new AppError('validation_failed', 'This plugin has more than 32 files. The agent tool accepts at most 32.', [{ path: 'files', message: 'This plugin has more than 32 files. The agent tool accepts at most 32.' }])
  }
  let total = 0
  const packed: { path: string; bytes: Buffer }[] = []
  for (const [path, text] of entries) {
    if (!TEXT_EXT.test(path)) {
      throw new AppError('validation_failed', TEXT_ONLY, [{ path, message: TEXT_ONLY }])
    }
    const bytes = Buffer.from(text, 'utf8')
    total += bytes.length
    packed.push({ path, bytes })
  }
  if (total > MAX_BYTES) {
    throw new AppError('validation_failed', 'This plugin is over 512 KiB. The agent tool accepts at most 512 KiB of text.', [{ path: 'files', message: 'This plugin is over 512 KiB. The agent tool accepts at most 512 KiB of text.' }])
  }
  try {
    return writeTarGz(packed)
  } catch (error) {
    if (error instanceof ArchiveError) throw new AppError('validation_failed', error.message, [{ path: error.path, message: error.message }])
    throw error
  }
}
