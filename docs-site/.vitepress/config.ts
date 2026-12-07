import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'Skewstone',
  description: 'Docs for Skewstone, the AI-first CMS.',
  lang: 'en-GB',
  cleanUrls: false,
  sitemap: { hostname: 'https://docs.skewstone.com' },
  themeConfig: {
    search: { provider: 'local' },
    siteTitle: 'Skewstone docs',
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Tools', link: '/reference/tools' },
      { text: 'Skewstone', link: 'https://skewstone.com/' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Get started', link: '/guide/getting-started' },
          { text: 'Connect an AI by MCP', link: '/guide/connect-ai' },
          { text: 'Editing overview', link: '/guide/editing' },
          { text: 'Take donations with Stripe', link: '/guide/stripe-donations' },
          { text: 'Review and publish', link: '/guide/review-and-publish' },
          { text: 'Tracking and consent', link: '/guide/tracking-and-consent' },
          { text: 'Plugins', link: '/guide/plugins' },
          { text: 'Several sites', link: '/guide/multisite' },
          { text: 'Hosting and install', link: '/guide/hosting' },
          { text: 'Deploy on a $6 VPS', link: '/guide/vps' },
          { text: 'Two-factor sign-in', link: '/guide/two-factor' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Tools', link: '/reference/tools' },
          { text: 'API', link: '/reference/api' },
        ],
      },
    ],
    footer: {
      message: 'Released under the <a href="/licence.html">MIT licence</a>.',
      copyright: 'Copyright (c) 2026 Spencer Martin Hardy',
    },
    outline: { label: 'On this page' },
  },
})
