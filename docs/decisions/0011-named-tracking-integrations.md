# 0011: Tracking through named integrations, not a raw script slot

- **Status:** Accepted
- **Date:** 2026-11-17

## Context

The feature inventory had an admin "slot for site-wide head and body snippets". That is arbitrary script on every page, which contradicts "no arbitrary custom code" and bypasses the embed allow-list and the Content Security Policy.

## Decision

- No raw snippet slot. Tracking and consent are **named integrations** configured by id in Settings > Tracking and consent: Google Analytics 4, Google Tag Manager, Plausible, and Cookiebot to start with.
- Each integration knows its domains, so the Content Security Policy and the embed allow-list are generated from it.
- Tracking scripts wait for consent: with Cookiebot, Google Consent Mode defaults to "denied" until the visitor agrees.
- **Google Tag Manager is the one deliberate escape hatch**: it can load other scripts. It is admin-only, changes go through approval, and the docs say plainly that it widens what can run on the site.

## Consequences

- The pilot charity's existing Cookiebot and analytics carry over by id.
- New tracking tools need a small code change to add an integration. That is intended.

## Amendment, 7 Dec 2026: consent default and a built-in banner

- `analytics.js` now always sets Google Consent Mode v2 to **denied** (`ad_storage`, `ad_user_data`, `ad_personalization`, `analytics_storage`) before any Google tag. Before this, no default was set and GA4 or Tag Manager could fire before consent.
- When GA4 or Tag Manager is set and Cookiebot is not, the public site shows a small first-party banner (Accept / Reject, equal weight) and a "Cookie settings" link in the footer. The choice is kept in `localStorage` (`skewstone-consent`) and sent as `gtag('consent','update', …)`.
- By default Google tags are not loaded at all until the visitor accepts. **Load Google tags before consent** (`tracking.tagsBeforeConsent`) switches to Consent Mode "advanced" (tags load with consent denied and send cookieless pings).
- With Cookiebot set, Cookiebot is the banner; tags load when it reports statistics consent.
- **Consent: Don't ask** (`tracking.consent: 'none'`) leaves Consent Mode out entirely. That is the owner's call, for sites where cookie laws don't apply.
- Plausible is cookieless and never triggers the banner.

## Amendment, 7 Dec 2026: owner choices (no-nanny)

- "No raw snippet slot" is now the default, not a ban. An admin can turn on **Allow custom HTML and scripts** (Settings › Checks and code, `choices.customCode`). That adds a Custom HTML section and a site-wide head snippet (`choices.headHtml`). Script, frame, image and stylesheet addresses named in the HTML are added to the page CSP, and inline `<script>`/`<style>` blocks get CSP hashes. Custom HTML never runs inside the builder preview, which shares the builder's origin.
- New tracking tools no longer need a code change: `tracking.scripts` takes up to 10 https script URLs, each marked `necessary` (loads straight away), `analytics` or `marketing` (both wait for consent, like Google tags). Their origins go into the page CSP.
