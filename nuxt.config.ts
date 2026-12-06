// https://nuxt.com/docs/api/configuration/nuxt-config
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { THEME_BOOTSTRAP_SCRIPT } from './app/utils/theme'
import { flowbiteClassDarkPlugin } from './build/flowbite-class-dark'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['./modules/flowbite-vue.ts', '@unkn0wn1/liquid-glass-nuxt'],
  // Glass components for the design preview page (vendored packages, ADR 0026). The package CSS is imported by that
  // page only, so it cannot touch the builder's own styles.
  liquidGlass: { css: false },
  hooks: {
    // Multisite stage 6 (ADR 0021 Q1): every builder page also answers at /s/<slug>/…, for another site.
    'pages:extend'(pages) {
      type Page = (typeof pages)[number]
      const prefix = (page: Page, top: boolean): Page => ({
        ...page,
        path: top ? `/s/:site${page.path === '/' ? '' : page.path}` : page.path,
        name: page.name ? `site-${page.name}` : undefined,
        children: page.children?.map((c) => prefix(c, false)),
      })
      for (const page of [...pages]) if (page.path !== '/login' && page.path !== '/showcase') pages.push(prefix(page, true))
    },
  },
  css: ['~/assets/css/main.css'],
  app: {
    head: {
      htmlAttrs: {
        lang: 'en',
      },
      title: 'Skewstone',
      script: [{ innerHTML: THEME_BOOTSTRAP_SCRIPT, tagPosition: 'head' }],
    },
  },
  vite: {
    plugins: [flowbiteClassDarkPlugin(), tailwindcss()],
  },
  typescript: {
    strict: true,
  },
  routeRules: {
    '/**': { headers: { 'cache-control': 'private, no-store' } },
    '/_nuxt/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
    '/login': { ssr: false },
    '/pages/**': { ssr: false },
    '/site-parts/**': { ssr: false },
    '/media/**': { ssr: false },
    '/forms/**': { ssr: false },
    '/approvals/**': { ssr: false },
    '/brand/**': { ssr: false },
    '/templates/**': { ssr: false },
    '/settings/**': { ssr: false },
    '/sections/**': { ssr: false },
    // Rendered on the server, the session check had no cookie and sent people to the sign-in page.
    '/account': { ssr: false },
    // Multisite stage 6: another site's builder, at /s/<slug>/… (the same pages, under a prefix).
    '/s/**': { ssr: false },
  },
  runtimeConfig: {
    version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string,
    public: {
      // Nitro expands this from the process environment before the config is frozen.
      // An unset key stays as the placeholder; the login page treats that as empty.
      turnstileSiteKey: '{{SITEBUILDER_TURNSTILE_SITE_KEY}}',
    },
  },
  nitro: {
    experimental: {
      // Lets {{SITEBUILDER_TURNSTILE_SITE_KEY}} resolve at process start. The shared
      // runtime config is frozen before plugins run, so a later assignment throws.
      envExpansion: true,
    },
    // SQL migrations ship inside the server build (ADR 0009).
    serverAssets: [{ baseName: 'migrations', dir: fileURLToPath(new URL('./server/db/migrations', import.meta.url)) }],
  },
})
