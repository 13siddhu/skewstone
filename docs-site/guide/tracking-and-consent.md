---
title: Tracking and consent
---

# Tracking and consent

Set tracking under **Settings, Tracking**. Named integrations take an id: Google Analytics 4, Google Tag Manager, Plausible, and optionally Cookiebot. You can also add other scripts by https address, each marked `analytics`, `marketing` or `necessary`.

A built-in consent banner appears when something needs consent (Google Analytics, Tag Manager, or an extra script that is not marked necessary), visitors are asked first (the default), and Cookiebot is not set. Plausible is cookieless, so it never needs the banner. If both a GA4 id and a Tag Manager id are set, the public site loads Tag Manager only; add the GA4 tag inside that container, or clear the Tag Manager id.

## Consent options

These are the settings on that screen (`consent` and `tagsBeforeConsent` in the site settings):

- **Ask visitors first** (`consent: banner`, the default). Google Consent Mode starts as denied until a visitor accepts. The built-in banner is used, unless a Cookiebot domain group id is set, in which case Cookiebot's own banner is used instead. You can optionally set the built-in banner's wording.
- **Don't ask** (`consent: none`). Consent Mode is left out entirely. Use this only where cookie laws do not apply.
- **Load Google tags before consent** (`tagsBeforeConsent`, off by default, and only offered when asking visitors first). Google tags load straight away with consent still denied (cookieless pings). Otherwise the tags wait until the visitor accepts.

Analytics and marketing extra scripts wait for consent the same way; necessary ones load straight away.
