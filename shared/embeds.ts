// Registered embed providers: what the admin pastes, the iframe src, and the page CSP origins.
// Presets are iframe-only. The generic iframe is the one that follows choices.embedHosts / embedAnyHost.
import { EMBED_PROVIDER_KEYS } from './settings'

export type EmbedProvider = (typeof EMBED_PROVIDER_KEYS)[number]

export const EMBED_VALUE_MAX = 4000
/** Generic iframe sandbox. The frame is a third-party origin; these are the allowances it gets. */
export const GENERIC_IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups'

const ID = /^[A-Za-z0-9_-]{1,100}$/
const VIMEO_ID = /^\d{1,12}$/
const VIMEO_HASH = /^[A-Za-z0-9]{4,32}$/
const EVENT_ID = /^\d{6,20}$/
const CALENDLY_SEGMENT = /^[A-Za-z0-9_-]{1,80}$/

/** Public Eventbrite sites. The checkout iframe stays on the same host as the event link. */
const EVENTBRITE_TLDS = ['com', 'co.uk', 'ca', 'com.au', 'ie', 'de', 'fr', 'es', 'nl', 'be', 'ch', 'at', 'it', 'se', 'dk', 'fi', 'pt', 'pl', 'sg', 'hk', 'co.nz', 'com.br', 'com.mx', 'cl', 'com.ar']

export const EMBED_PROVIDER_LABELS: Record<EmbedProvider, string> = {
  virtuous: 'Virtuous donation forms',
  youtube: 'YouTube',
  tally: 'Tally forms',
  google_forms: 'Google Forms',
  vimeo: 'Vimeo',
  google_maps: 'Google Maps',
  calendly: 'Calendly',
  mailchimp: 'Mailchimp signup',
  eventbrite: 'Eventbrite',
  iframe: 'Any https page (generic iframe)',
}

export const EMBED_INPUT_HINTS: Record<EmbedProvider, string> = {
  virtuous: 'The Virtuous form id.',
  youtube: 'The YouTube video id.',
  tally: 'The Tally form id.',
  google_forms: 'The Google Forms id (the part after /d/e/).',
  vimeo: 'A Vimeo link or the video number. An unlisted link keeps its privacy hash.',
  google_maps: 'The embed address from Google Maps: Share, then Embed a map. It starts with https://www.google.com/maps/embed.',
  calendly: 'Your Calendly link, like https://calendly.com/your-name/30min.',
  mailchimp: 'The hosted signup form link. It looks like https://us1.list-manage.com/subscribe?u=…&id=….',
  eventbrite: 'The event link, or the event number. The page frames Eventbrite checkout, not their script.',
  iframe: 'Any https address. The host must be allowed under Settings › Security, unless any https host is on.',
}

export interface EmbedView {
  config: Record<string, string>
  /** Null for Virtuous, which is a script island rather than an iframe. */
  src: string | null
  frameOrigins: string[]
  referrerPolicy: 'no-referrer' | 'strict-origin-when-cross-origin'
  sandbox?: string
  allow?: string
}

export type EmbedResolution = { ok: true; view: EmbedView } | { ok: false; error: string; path: string }

const fail = (error: string, path: string): EmbedResolution => ({ ok: false, error, path })

function view(config: Record<string, string>, src: string | null, extra: Partial<Pick<EmbedView, 'referrerPolicy' | 'sandbox' | 'allow'>> = {}): EmbedResolution {
  return {
    ok: true,
    view: {
      config,
      src,
      frameOrigins: src ? [new URL(src).origin] : [],
      referrerPolicy: extra.referrerPolicy ?? 'no-referrer',
      ...(extra.sandbox ? { sandbox: extra.sandbox } : {}),
      ...(extra.allow ? { allow: extra.allow } : {}),
    },
  }
}

function tooLong(config: Record<string, string>): EmbedResolution | null {
  for (const [key, value] of Object.entries(config)) {
    if (value.length > EMBED_VALUE_MAX) return fail(`Keep ${key} under ${EMBED_VALUE_MAX.toLocaleString('en-GB')} characters.`, `config.${key}`)
  }
  return null
}

/** https only. http, javascript and data are refused. No username, password, or non-default port. */
function httpsUrl(raw: string, path: string): { ok: true; url: URL } | EmbedResolution {
  const value = raw.trim()
  const lower = value.toLowerCase()
  if (!value) return fail('Add an https address.', path)
  if (lower.startsWith('http:') || lower.startsWith('javascript:') || lower.startsWith('data:') || value.startsWith('//')) {
    return fail('Use an https address. http, javascript and data addresses are refused.', path)
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return fail('That address is not a valid URL.', path)
  }
  if (url.protocol !== 'https:') return fail('Use an https address. http, javascript and data addresses are refused.', path)
  if (url.username || url.password) return fail('The address must not include a username or password.', path)
  if (url.port && url.port !== '443') return fail('Leave the port off the address.', path)
  if (!url.hostname) return fail('That address has no host.', path)
  url.hash = ''
  return { ok: true, url }
}

function hostAllowed(hostname: string, policy: { embedHosts: string[]; embedAnyHost: boolean }): boolean {
  if (policy.embedAnyHost) return true
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return policy.embedHosts.some((item) => item.toLowerCase().replace(/\.$/, '') === host)
}

function idField(config: Record<string, string>, key: string): EmbedResolution | { ok: true; id: string } {
  const id = (config[key] ?? '').trim()
  if (!ID.test(id)) return fail(`Add a valid ${key}.`, `config.${key}`)
  return { ok: true, id }
}

function resolveVimeo(config: Record<string, string>): EmbedResolution {
  const raw = (config.videoId ?? config.url ?? '').trim()
  if (!raw) return fail('Add a Vimeo link or video number.', 'config.videoId')
  let videoId = ''
  let hash = ''
  if (VIMEO_ID.test(raw)) {
    videoId = raw
    hash = (config.hash ?? '').trim()
    if (hash && !VIMEO_HASH.test(hash)) return fail('That Vimeo privacy hash is not valid.', 'config.hash')
  } else {
    const parsed = httpsUrl(raw, 'config.videoId')
    if (!('url' in parsed)) return parsed
    const host = parsed.url.hostname.toLowerCase()
    if (host === 'vimeo.com' || host === 'www.vimeo.com') {
      const parts = parsed.url.pathname.split('/').filter(Boolean)
      if (parts.length === 1 && VIMEO_ID.test(parts[0]!)) videoId = parts[0]!
      else if (parts.length === 2 && VIMEO_ID.test(parts[0]!) && VIMEO_HASH.test(parts[1]!)) {
        videoId = parts[0]!
        hash = parts[1]!
      } else return fail('Use a Vimeo video link, like https://vimeo.com/123456789.', 'config.videoId')
    } else if (host === 'player.vimeo.com') {
      const match = /^\/video\/(\d{1,12})$/.exec(parsed.url.pathname)
      if (!match) return fail('Use a Vimeo video link, like https://player.vimeo.com/video/123456789.', 'config.videoId')
      videoId = match[1]!
      const fromQuery = parsed.url.searchParams.get('h') ?? ''
      if (fromQuery && !VIMEO_HASH.test(fromQuery)) return fail('That Vimeo privacy hash is not valid.', 'config.videoId')
      hash = fromQuery
    } else return fail('Use a vimeo.com or player.vimeo.com link.', 'config.videoId')
  }
  const src = hash ? `https://player.vimeo.com/video/${videoId}?h=${hash}` : `https://player.vimeo.com/video/${videoId}`
  return view(hash ? { videoId, hash } : { videoId }, src, { allow: 'fullscreen; picture-in-picture' })
}

function resolveMaps(config: Record<string, string>): EmbedResolution {
  const parsed = httpsUrl(config.url ?? '', 'config.url')
  if (!('url' in parsed)) return parsed
  const url = parsed.url
  if (url.hostname.toLowerCase() !== 'www.google.com') {
    return fail('Paste the embed address from Share → Embed a map. It starts with https://www.google.com/maps/embed.', 'config.url')
  }
  const path = url.pathname
  const v1 = /^\/maps\/embed\/v1\/(place|view|directions|streetview|search)\/?$/.exec(path)
  const mine = /^\/maps\/d\/(?:[^/]+\/)*embed\/?$/.test(path)
  const plain = path === '/maps/embed' || path === '/maps/embed/'
  if (v1) {
    if (!url.searchParams.get('key')?.trim()) return fail('A Maps Embed API address needs its key.', 'config.url')
  } else if (mine) {
    if (!url.searchParams.get('mid')?.trim()) return fail('A My Maps embed address needs its mid.', 'config.url')
  } else if (plain) {
    if (!url.searchParams.get('pb')?.trim()) return fail('Paste the embed address from Share → Embed a map.', 'config.url')
  } else {
    return fail('Paste the embed address from Share → Embed a map, not the place page.', 'config.url')
  }
  return view({ url: url.href }, url.href, { referrerPolicy: v1 ? 'strict-origin-when-cross-origin' : 'no-referrer' })
}

function resolveCalendly(config: Record<string, string>): EmbedResolution {
  const parsed = httpsUrl(config.url ?? '', 'config.url')
  if (!('url' in parsed)) return parsed
  const host = parsed.url.hostname.toLowerCase()
  if (host !== 'calendly.com' && host !== 'www.calendly.com') return fail('Use a calendly.com link.', 'config.url')
  const segments = parsed.url.pathname.split('/').filter(Boolean)
  if (segments.length < 1 || segments.length > 3 || segments.some((part) => !CALENDLY_SEGMENT.test(part))) {
    return fail('Use a scheduling link, like https://calendly.com/your-name/30min.', 'config.url')
  }
  const src = `https://calendly.com/${segments.join('/')}${parsed.url.search}`
  return view({ url: src }, src)
}

function resolveMailchimp(config: Record<string, string>): EmbedResolution {
  const parsed = httpsUrl(config.url ?? '', 'config.url')
  if (!('url' in parsed)) return parsed
  const host = parsed.url.hostname.toLowerCase()
  if (!/^(?:[a-z0-9-]+\.)+list-manage\.com$/.test(host)) return fail('Use the hosted signup form link on list-manage.com.', 'config.url')
  const path = parsed.url.pathname.replace(/\/$/, '')
  if (path === '/subscribe/post' || path.startsWith('/subscribe/post/')) {
    return fail('Use the hosted form link (the address visitors open), not the form’s post address.', 'config.url')
  }
  if (path !== '/subscribe') return fail('Use the hosted signup form link (…/subscribe?u=…&id=…).', 'config.url')
  const user = parsed.url.searchParams.get('u')?.trim() ?? ''
  const id = parsed.url.searchParams.get('id')?.trim() ?? ''
  if (!user || !id) return fail('The hosted form link needs both u and id.', 'config.url')
  return view({ url: parsed.url.href }, parsed.url.href)
}

function eventbriteHost(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  const bare = host.startsWith('www.') ? host.slice(4) : host
  for (const tld of EVENTBRITE_TLDS) {
    if (bare === `eventbrite.${tld}`) return `www.eventbrite.${tld}`
  }
  return null
}

function eventbriteSrc(host: string, eventId: string): EmbedResolution {
  return view({ eventId, host }, `https://${host}/checkout-external?eid=${eventId}`)
}

function resolveEventbrite(config: Record<string, string>): EmbedResolution {
  const raw = (config.url || config.eventId || '').trim()
  if (!raw) return fail('Add an Eventbrite event link or event number.', 'config.eventId')
  if (EVENT_ID.test(raw) && !config.url) {
    const host = config.host ? eventbriteHost(config.host) : 'www.eventbrite.com'
    if (!host) return fail('That Eventbrite site is not supported.', 'config.host')
    return eventbriteSrc(host, raw)
  }
  const parsed = httpsUrl(raw, 'config.eventId')
  if (!('url' in parsed)) return parsed
  const host = eventbriteHost(parsed.url.hostname)
  if (!host) return fail('Use an eventbrite.com link (or another Eventbrite country site).', 'config.eventId')
  const parts = parsed.url.pathname.split('/').filter(Boolean)
  if (parts[0] === 'checkout-external' && parts.length === 1) {
    const eid = parsed.url.searchParams.get('eid') ?? ''
    if (!EVENT_ID.test(eid)) return fail('That checkout link has no event number.', 'config.eventId')
    return eventbriteSrc(host, eid)
  }
  if (parts[0] === 'e' && parts.length === 2) {
    const match = /(?:^|-)(\d{6,20})$/.exec(parts[1]!)
    if (!match) return fail('Use the event link. The event number is at the end of it.', 'config.eventId')
    return eventbriteSrc(host, match[1]!)
  }
  return fail('Use the event link, or the event number.', 'config.eventId')
}

function resolveIframe(config: Record<string, string>, policy: { embedHosts: string[]; embedAnyHost: boolean }): EmbedResolution {
  const parsed = httpsUrl(config.url ?? '', 'config.url')
  if (!('url' in parsed)) return parsed
  if (!hostAllowed(parsed.url.hostname, policy)) {
    return fail('This host is not allowed. Add it under Settings › Security, or turn on any https host.', 'config.url')
  }
  return view({ url: parsed.url.href }, parsed.url.href, { sandbox: GENERIC_IFRAME_SANDBOX })
}

/**
 * Turn the admin's fields into a stored config, an iframe src, and the frame-src origins.
 * The host policy is only read for the generic iframe.
 */
export function resolveEmbed(provider: string, config: Record<string, string>, policy: { embedHosts?: string[]; embedAnyHost?: boolean } = {}): EmbedResolution {
  const long = tooLong(config)
  if (long) return long
  if (!(EMBED_PROVIDER_KEYS as readonly string[]).includes(provider)) return fail(`"${provider}" isn't a supported provider.`, 'provider')
  if (provider === 'virtuous' || provider === 'tally' || provider === 'google_forms') {
    const id = idField(config, 'formId')
    if (!('id' in id)) return id
    if (provider === 'tally') return view({ formId: id.id }, `https://tally.so/r/${id.id}`)
    if (provider === 'google_forms') return view({ formId: id.id }, `https://docs.google.com/forms/d/e/${id.id}/viewform?embedded=true`)
    return view({ formId: id.id }, null)
  }
  if (provider === 'youtube') {
    const id = idField(config, 'videoId')
    if (!('id' in id)) return id
    return view({ videoId: id.id }, `https://www.youtube-nocookie.com/embed/${id.id}`)
  }
  if (provider === 'vimeo') return resolveVimeo(config)
  if (provider === 'google_maps') return resolveMaps(config)
  if (provider === 'calendly') return resolveCalendly(config)
  if (provider === 'mailchimp') return resolveMailchimp(config)
  if (provider === 'eventbrite') return resolveEventbrite(config)
  return resolveIframe(config, { embedHosts: policy.embedHosts ?? [], embedAnyHost: policy.embedAnyHost ?? false })
}

/** The one field the Forms screen sends for each provider. */
export function embedInputConfig(provider: string, raw: string): Record<string, string> {
  if (provider === 'youtube' || provider === 'vimeo') return { videoId: raw }
  if (provider === 'virtuous' || provider === 'tally' || provider === 'google_forms') return { formId: raw }
  if (provider === 'eventbrite') return { eventId: raw }
  return { url: raw }
}
