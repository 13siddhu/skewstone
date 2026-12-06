// glass.js: the small loader every page with a [data-glass] hook gets (ADR 0027). It decides whether this
// visitor gets glass at all, and only then fetches the engine (glass-engine.js) once a hooked element nears
// the viewport, when the browser is idle. Until then, and whenever it says no, the page is the plain theme look.
// No inline styles, no <style> tags, no eval: the page CSP (script-src 'self', style-src 'self' + hash) holds.

type Reason = 'reduced-motion' | 'reduced-transparency' | 'save-data' | 'low-end' | 'no-webgl2' | 'none'

const root = document.documentElement

function reason(): Reason {
  const media = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches
  if (media('(prefers-reduced-motion: reduce)')) return 'reduced-motion'
  if (media('(prefers-reduced-transparency: reduce)')) return 'reduced-transparency'
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number }
  if (nav.connection?.saveData) return 'save-data'
  if ((nav.deviceMemory ?? 8) <= 2 || (nav.hardwareConcurrency ?? 8) <= 2) return 'low-end'
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return 'no-webgl2'
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    return 'no-webgl2'
  }
  return 'none'
}

function idle(run: () => void) {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 1500 })
  else setTimeout(run, 200)
}

function start() {
  const hosts = document.querySelectorAll('[data-glass]')
  if (!hosts.length) return
  const why = reason()
  if (why !== 'none') {
    root.dataset.glassState = `off:${why}`
    return
  }
  root.dataset.glassState = 'waiting'
  let loading = false
  const load = () => {
    if (loading) return
    loading = true
    io?.disconnect()
    idle(() => {
      root.dataset.glassState = 'loading'
      // Same origin, so CSP 'self' covers both.
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = '/glass.css'
      document.head.appendChild(link)
      import(/* @vite-ignore */ '/glass-engine.js' as string)
        .then((m: { start: () => void }) => m.start())
        .catch(() => (root.dataset.glassState = 'off:failed'))
    })
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && load(), { rootMargin: '200px' }) : null
  if (!io) return load()
  hosts.forEach((el) => io.observe(el))
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()
