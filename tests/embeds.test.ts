import { describe, expect, it } from 'vitest'
import { readEmbedChoices } from '../shared/choices-embeds'
import { GENERIC_IFRAME_SANDBOX, resolveEmbed, type EmbedResolution } from '../shared/embeds'
import { settingsPatchSchema } from '../shared/settings'
import { emptyPageDoc } from '../shared/page'
import { richTextFromParagraphs } from '../shared/richtext'
import { renderPageHtml, type SiteRenderContext } from '../server/services/render'
import { archiveEmbed, createEmbed, listEmbeds } from '../server/services/site'
import { updateSettings } from '../server/services/settings'
import { setup } from './helpers'

const EMB = 'emb_00000000000000000000000001'
const OPEN = { embedHosts: [] as string[], embedAnyHost: true }
const CLOSED = { embedHosts: [] as string[], embedAnyHost: false }

function ok(result: EmbedResolution) {
  expect(result.ok, result.ok ? '' : result.error).toBe(true)
  if (!result.ok) throw new Error(result.error)
  return result.view
}

function site(overrides: Partial<SiteRenderContext> = {}): SiteRenderContext {
  return {
    name: 'Test charity',
    origin: 'https://example.org',
    titlePattern: '{page} | {site}',
    allowIndexing: true,
    defaultSocialImage: null,
    tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
    header: null,
    footer: null,
    banner: null,
    menus: {},
    pagesById: {},
    media: {},
    embeds: {},
    ...overrides,
  }
}

function frameSrc(csp: string) {
  return csp.split('; ').find((part) => part.startsWith('frame-src'))?.replace(/;$/, '')
}

describe('embed presets', () => {
  it('keeps the original providers on the same src and origin', () => {
    expect(ok(resolveEmbed('youtube', { videoId: 'dQw4w9wgGcQ' })).src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9wgGcQ')
    expect(ok(resolveEmbed('youtube', { videoId: 'dQw4w9wgGcQ' })).frameOrigins).toEqual(['https://www.youtube-nocookie.com'])
    expect(ok(resolveEmbed('tally', { formId: 'abc123' })).src).toBe('https://tally.so/r/abc123')
    expect(ok(resolveEmbed('tally', { formId: 'abc123' })).frameOrigins).toEqual(['https://tally.so'])
    expect(ok(resolveEmbed('google_forms', { formId: 'abc_123' })).src).toBe('https://docs.google.com/forms/d/e/abc_123/viewform?embedded=true')
    expect(ok(resolveEmbed('google_forms', { formId: 'abc_123' })).frameOrigins).toEqual(['https://docs.google.com'])
    expect(ok(resolveEmbed('virtuous', { formId: 'winter2026' })).src).toBeNull()
    expect(resolveEmbed('youtube', { videoId: 'not a url' }).ok).toBe(false)
  })

  it('resolves Vimeo from an id, a link, or an unlisted hash', () => {
    const id = ok(resolveEmbed('vimeo', { videoId: '76979871' }))
    expect(id.src).toBe('https://player.vimeo.com/video/76979871')
    expect(id.frameOrigins).toEqual(['https://player.vimeo.com'])
    expect(id.allow).toBe('fullscreen; picture-in-picture')
    expect(id.sandbox).toBeUndefined()
    const link = ok(resolveEmbed('vimeo', { videoId: 'https://vimeo.com/76979871/913062c8ff' }))
    expect(link.src).toBe('https://player.vimeo.com/video/76979871?h=913062c8ff')
    expect(link.config).toEqual({ videoId: '76979871', hash: '913062c8ff' })
    const player = ok(resolveEmbed('vimeo', { videoId: 'https://player.vimeo.com/video/76979871?h=913062c8ff&autoplay=1' }))
    expect(player.src).toBe('https://player.vimeo.com/video/76979871?h=913062c8ff')
    expect(resolveEmbed('vimeo', { videoId: 'http://vimeo.com/76979871' }).ok).toBe(false)
    expect(resolveEmbed('vimeo', { videoId: 'https://example.com/76979871' }).ok).toBe(false)
  })

  it('accepts a Google Maps embed URL and refuses a place page', () => {
    const embed = ok(resolveEmbed('google_maps', { url: 'https://www.google.com/maps/embed?pb=abc123' }))
    expect(embed.src).toBe('https://www.google.com/maps/embed?pb=abc123')
    expect(embed.frameOrigins).toEqual(['https://www.google.com'])
    expect(embed.referrerPolicy).toBe('no-referrer')
    const api = ok(resolveEmbed('google_maps', { url: 'https://www.google.com/maps/embed/v1/place?key=abc&q=London' }))
    expect(api.frameOrigins).toEqual(['https://www.google.com'])
    expect(api.referrerPolicy).toBe('strict-origin-when-cross-origin')
    const mine = ok(resolveEmbed('google_maps', { url: 'https://www.google.com/maps/d/embed?mid=map1' }))
    expect(mine.frameOrigins).toEqual(['https://www.google.com'])
    const place = resolveEmbed('google_maps', { url: 'https://www.google.com/maps/place/London' })
    expect(place.ok).toBe(false)
    expect(resolveEmbed('google_maps', { url: 'https://maps.google.com/maps?q=London' }).ok).toBe(false)
  })

  it('accepts a Calendly scheduling link and refuses other Calendly hosts', () => {
    const link = ok(resolveEmbed('calendly', { url: 'https://www.calendly.com/river-charity/30min?hide_gdpr_banner=1' }))
    expect(link.src).toBe('https://calendly.com/river-charity/30min?hide_gdpr_banner=1')
    expect(link.frameOrigins).toEqual(['https://calendly.com'])
    expect(resolveEmbed('calendly', { url: 'https://assets.calendly.com/assets/external/widget.js' }).ok).toBe(false)
    expect(resolveEmbed('calendly', { url: 'https://calendly.com/' }).ok).toBe(false)
  })

  it('accepts a Mailchimp hosted form and refuses the post address', () => {
    const form = ok(resolveEmbed('mailchimp', { url: 'https://us1.list-manage.com/subscribe?u=abc123&id=def456' }))
    expect(form.src).toBe('https://us1.list-manage.com/subscribe?u=abc123&id=def456')
    expect(form.frameOrigins).toEqual(['https://us1.list-manage.com'])
    const named = ok(resolveEmbed('mailchimp', { url: 'https://riverside.us1.list-manage.com/subscribe?u=abc&id=def' }))
    expect(named.frameOrigins).toEqual(['https://riverside.us1.list-manage.com'])
    const post = resolveEmbed('mailchimp', { url: 'https://us1.list-manage.com/subscribe/post?u=abc&id=def' })
    expect(post.ok).toBe(false)
    if (!post.ok) expect(post.error).toMatch(/hosted form link/)
    expect(resolveEmbed('mailchimp', { url: 'https://mailchimp.com/subscribe?u=abc&id=def' }).ok).toBe(false)
  })

  it('turns an Eventbrite event link into a checkout iframe on the same host', () => {
    const uk = ok(resolveEmbed('eventbrite', { eventId: 'https://www.eventbrite.co.uk/e/winter-concert-tickets-123456789012' }))
    expect(uk.src).toBe('https://www.eventbrite.co.uk/checkout-external?eid=123456789012')
    expect(uk.frameOrigins).toEqual(['https://www.eventbrite.co.uk'])
    expect(uk.config).toEqual({ eventId: '123456789012', host: 'www.eventbrite.co.uk' })
    const id = ok(resolveEmbed('eventbrite', { eventId: '123456789012' }))
    expect(id.src).toBe('https://www.eventbrite.com/checkout-external?eid=123456789012')
    expect(id.frameOrigins).toEqual(['https://www.eventbrite.com'])
    expect(resolveEmbed('eventbrite', { eventId: 'https://www.eventbrite.com/d/united-kingdom/events/' }).ok).toBe(false)
  })
})

describe('generic iframe', () => {
  it('allows a listed host, any host, and still refuses http, javascript, data, userinfo and ports', () => {
    expect(readEmbedChoices(undefined)).toEqual({ embedHosts: [], embedAnyHost: false })
    const denied = resolveEmbed('iframe', { url: 'https://example.com/hello' }, CLOSED)
    expect(denied.ok).toBe(false)
    const listed = ok(resolveEmbed('iframe', { url: 'https://example.com/hello' }, { embedHosts: ['Example.com'], embedAnyHost: false }))
    expect(listed.src).toBe('https://example.com/hello')
    expect(listed.frameOrigins).toEqual(['https://example.com'])
    expect(listed.sandbox).toBe(GENERIC_IFRAME_SANDBOX)
    expect(resolveEmbed('iframe', { url: 'https://www.example.com/hello' }, { embedHosts: ['example.com'] }).ok).toBe(false)
    const any = ok(resolveEmbed('iframe', { url: 'https://other.test/a' }, OPEN))
    expect(any.frameOrigins).toEqual(['https://other.test'])
    for (const url of ['http://example.com/a', 'javascript:alert(1)', 'data:text/html,hi', 'https://user:pass@example.com/a', 'https://example.com:444/a']) {
      expect(resolveEmbed('iframe', { url }, OPEN).ok, url).toBe(false)
    }
    expect(settingsPatchSchema.safeParse({ choices: { embedHosts: ['*.example.com'] } }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ choices: { embedHosts: ['example.com'], embedAnyHost: false } }).success).toBe(true)
  })
})

describe('embed registration', () => {
  it('stores a normalised config, enforces the host list, and archives', () => {
    const w = setup()
    expect(() => createEmbed(w.ctx, w.publisher, { provider: 'vimeo', name: 'Film', config: { videoId: '76979871' } })).toThrow()
    const created = createEmbed(w.ctx, w.editor, { provider: 'vimeo', name: 'Film', config: { videoId: 'https://vimeo.com/76979871' } })
    expect(listEmbeds(w.ctx).find((row) => row.id === created.id)?.config).toEqual({ videoId: '76979871' })
    expect(() => createEmbed(w.ctx, w.editor, { provider: 'iframe', name: 'Widget', config: { url: 'https://example.com/a' } })).toThrow(/not allowed/)
    updateSettings(w.ctx, w.admin, { choices: { embedHosts: ['example.com'] } })
    const frame = createEmbed(w.ctx, w.editor, { provider: 'iframe', name: 'Widget', config: { url: 'https://example.com/a' } })
    expect(frame.id).toBeTruthy()
    updateSettings(w.ctx, w.admin, { choices: { embedAnyHost: true } })
    expect(() => createEmbed(w.ctx, w.editor, { provider: 'iframe', name: 'Bad', config: { url: 'http://example.com/a' } })).toThrow(/https/)
    archiveEmbed(w.ctx, w.editor, frame.id)
    expect(listEmbeds(w.ctx).some((row) => row.id === frame.id)).toBe(false)
    expect(() => archiveEmbed(w.ctx, w.publisher, created.id)).toThrow()
  })
})

describe('embed rendering', () => {
  it('adds a Vimeo origin only on the page that renders it', async () => {
    const embeds = { [EMB]: { id: EMB, provider: 'vimeo', name: 'A film', config: { videoId: '76979871' } } }
    const used = emptyPageDoc('Film')
    used.blocks = [{ id: 'b1', type: 'Embed', v: 1, props: { embed: EMB, title: 'A film' } }]
    const rendered = await renderPageHtml({ doc: used, pageId: 'pg_film', versionId: 'ver_1', path: '/film', site: site({ embeds }) })
    expect(frameSrc(rendered.csp)).toBe('frame-src https://player.vimeo.com')
    expect(rendered.csp).not.toMatch(/script-src[^;]*player\.vimeo\.com/)
    expect(rendered.html).toContain('https://player.vimeo.com/video/76979871')
    expect(rendered.html).not.toContain('sandbox=')
    const plain = emptyPageDoc('Plain')
    plain.blocks = [{ id: 'b1', type: 'RichText', v: 1, props: { content: richTextFromParagraphs(['Hello']) } }]
    const unused = await renderPageHtml({ doc: plain, pageId: 'pg_plain', versionId: 'ver_1', path: '/plain', site: site({ embeds }) })
    expect(frameSrc(unused.csp)).toBe("frame-src 'none'")
    expect(unused.html).not.toContain('player.vimeo.com')
  })

  it('sandboxes a generic iframe when the host is allowed, and leaves it out when it is not', async () => {
    const embeds = { [EMB]: { id: EMB, provider: 'iframe', name: 'Sign up', config: { url: 'https://example.com/form' } } }
    const doc = emptyPageDoc('Join')
    doc.blocks = [{ id: 'b1', type: 'Embed', v: 1, props: { embed: EMB, title: 'Sign up' } }]
    const allowed = await renderPageHtml({
      doc,
      pageId: 'pg_join',
      versionId: 'ver_1',
      path: '/join',
      site: site({ embeds, embedPolicy: { embedHosts: ['example.com'], embedAnyHost: false } }),
    })
    expect(frameSrc(allowed.csp)).toBe('frame-src https://example.com')
    expect(allowed.html).toContain(`sandbox="${GENERIC_IFRAME_SANDBOX}"`)
    expect(allowed.html).toContain('title="Sign up"')
    expect(allowed.html).toContain('src="https://example.com/form"')
    const blocked = await renderPageHtml({
      doc,
      pageId: 'pg_join',
      versionId: 'ver_1',
      path: '/join',
      site: site({ embeds, embedPolicy: { embedHosts: [], embedAnyHost: false } }),
    })
    expect(frameSrc(blocked.csp)).toBe("frame-src 'none'")
    expect(blocked.html).toContain('This embed is not available.')
    expect(blocked.html).not.toContain('example.com')
  })
})
