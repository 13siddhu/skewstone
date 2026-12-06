// Custom HTML (no-nanny G3): what a pasted snippet needs in the page CSP. Off unless the admin turns custom code on.
// Script, frame, image and stylesheet addresses become CSP origins; inline <script> and <style> become hashes.
import { createHash } from 'node:crypto'

export interface CustomHtmlSources {
  scripts: string[]
  frames: string[]
  images: string[]
  styles: string[]
  scriptHashes: string[]
  styleHashes: string[]
}

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`

function originOf(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw.trim().replace(/&amp;/g, '&'))
    return u.protocol === 'https:' || u.protocol === 'http:' ? `${u.protocol}//${u.host}` : null
  } catch {
    return null
  }
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined
}

export function customHtmlSources(html: string): CustomHtmlSources {
  const out: CustomHtmlSources = { scripts: [], frames: [], images: [], styles: [], scriptHashes: [], styleHashes: [] }
  const add = (list: string[], value: string | null) => {
    if (value && !list.includes(value)) list.push(value)
  }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const src = attr(m[1]!, 'src')
    if (src) add(out.scripts, originOf(src))
    else if (m[2]!.trim()) add(out.scriptHashes, sha256(m[2]!))
  }
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) if (m[1]!.trim()) add(out.styleHashes, sha256(m[1]!))
  for (const m of html.matchAll(/<iframe\b[^>]*>/gi)) add(out.frames, originOf(attr(m[0], 'src')))
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) add(out.images, originOf(attr(m[0], 'src')))
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) if (/stylesheet/i.test(attr(m[0], 'rel') ?? '')) add(out.styles, originOf(attr(m[0], 'href')))
  return out
}
