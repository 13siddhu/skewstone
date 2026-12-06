import { ApiError } from '../utils/api'

export default defineNuxtRouteMiddleware(async (to) => {
  // Accepting an invite happens before there is an account to sign in with.
  if (to.path === '/invite') return
  // The glass design preview is a public page (no builder data on it).
  if (to.path === '/showcase') return
  const { user, loaded, load } = useSession()
  if (!loaded.value) {
    try {
      await load()
    } catch (error) {
      // Not a member of the site in the address (multisite): go to the sites you can open.
      if (error instanceof ApiError && error.status === 404 && typeof to.params.site === 'string') return navigateTo('/pages', { external: true })
      if (to.path !== '/login') return navigateTo({ path: '/login', query: { next: to.fullPath } })
      return
    }
  }
  if (to.path === '/login') {
    if (user.value) return navigateTo('/pages')
    return
  }
  if (!user.value) return navigateTo({ path: '/login', query: { next: to.fullPath } })
})
