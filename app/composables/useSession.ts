import { api, ApiError } from '../utils/api'
import { setDefaultSiteSlug } from '../utils/site-scope'
import type { Role } from '#shared/roles'

export interface SessionUser {
  id: string
  name: string
  email: string
  role: Role
  isOperator: boolean
}

export interface SessionSite {
  name: string
  primaryDomain: string | null
}

/** A site this person can switch to (multisite stage 6). */
export interface SessionSiteChoice {
  id: string
  slug: string
  name: string
  role: Role
  legacy: boolean
}

export function useSession() {
  const user = useState<SessionUser | null>('session-user', () => null)
  const site = useState<SessionSite | null>('session-site', () => null)
  const sites = useState<SessionSiteChoice[]>('session-sites', () => [])
  const loaded = useState('session-loaded', () => false)

  async function load() {
    try {
      const data = await api<{ user: SessionUser; site: SessionSite; sites?: SessionSiteChoice[] }>('/auth/me')
      user.value = data.user
      site.value = data.site
      sites.value = data.sites ?? []
      setDefaultSiteSlug(sites.value.find((s) => s.legacy)?.slug ?? null)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error
      user.value = null
      site.value = null
    } finally {
      loaded.value = true
    }
  }

  async function login(email: string, password: string, turnstileToken?: string) {
    const data = await api<{ user?: SessionUser; site?: SessionSite; twoFactorRequired?: boolean; challenge?: string }>('/auth/login', {
      method: 'POST',
      body: { email, password, ...(turnstileToken ? { turnstileToken } : {}) },
    })
    if (data.twoFactorRequired) {
      if (!data.challenge) throw new ApiError(500, 'internal', 'Sign-in did not return a code challenge.')
      return { twoFactorRequired: true as const, challenge: data.challenge }
    }
    if (!data.user) throw new ApiError(500, 'internal', 'Sign-in did not return an account.')
    user.value = data.user
    if (data.site) site.value = data.site
    else await load()
    loaded.value = true
    return { twoFactorRequired: false as const, user: data.user }
  }

  async function loginTotp(challenge: string, code: string) {
    const data = await api<{ user: SessionUser; site?: SessionSite }>('/auth/login/totp', { method: 'POST', body: { challenge, code } })
    user.value = data.user
    if (data.site) site.value = data.site
    else await load()
    loaded.value = true
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST', body: {} })
    setDefaultSiteSlug(null)
    user.value = null
    await navigateTo('/login')
  }

  return { user, site, sites, loaded, load, login, loginTotp, logout }
}
