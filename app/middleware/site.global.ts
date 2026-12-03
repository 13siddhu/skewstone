// Multisite stage 6: once the builder is showing another site (/s/<slug>/…), keep plain links (/pages, /media …) on
// that site. Leaving a site is a full load from the site switcher, so this never traps anyone.
export default defineNuxtRouteMiddleware((to, from) => {
  const site = typeof from.params.site === 'string' ? from.params.site : null
  if (!site || typeof to.params.site === 'string' || to.path === '/login' || to.path === '/invite') return
  return navigateTo(`/s/${site}${to.fullPath}`, { replace: true })
})
