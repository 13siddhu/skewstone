// Cloudflare Access in front of the builder is recommended, not required (ADR 0007, amendment 7 Dec 2026).
// When it is configured, server/middleware/00.access.ts checks the Access token on every request. Without it, people sign
// in with their Skewstone password and, if they turned it on, a two-factor code.
import { accessConfigFromEnv } from '../services/access'

export default defineNitroPlugin(() => {
  if (process.env.SITEBUILDER_DEMO_MODE === '1') return
  // Throws when only one of the two Access settings is set: that is a typo, not a choice.
  const access = accessConfigFromEnv(process.env)
  if (process.env.NODE_ENV !== 'production' || access) return
  console.info(JSON.stringify({ level: 'info', msg: 'Cloudflare Access is not configured: sign-in is by password, plus a two-factor code for people who turn it on. Serve the builder over HTTPS.' }))
})
