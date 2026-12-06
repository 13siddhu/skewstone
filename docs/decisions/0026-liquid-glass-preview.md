# 0026: Liquid glass components, vendored, on a design preview page only

- **Status:** Proposed (6 Dec 2026): a preview for Spencer to review; nothing here is on a live site
- **Date:** 2026-12-06
- **Related:** [ADR 0003](0003-static-output.md) (static output), [ADR 0001](0001-nuxt.md) (Nuxt)

## Context

Spencer asked to try the Vue port of Liquid Glass UI (`@unkn0wn1/liquid-glass-vue` and `@unkn0wn1/liquid-glass-nuxt`, a
fork of Bilal Abdullah Gürşen's MIT-licensed project) in the Skewstone showcase. The port draws glass with WebGL2 after
mount, and paints a plain CSS look on the server and when WebGL2 is missing.

Published sites are static HTML with no JavaScript written by the AI (ADR 0003), under a strict content policy. Vue
components cannot go there without breaking that rule. The only place the Nuxt module can live is the builder app.

## Decision

- Vendor the two `npm pack` tarballs in `vendor/liquid-glass/` and depend on them with `file:` (plus one `overrides`
  entry so the Nuxt module's own dependency resolves to the vendored copy). Nothing is published to npm.
- Register the module in `nuxt.config.ts` with `css: false` and import the package stylesheet in one page,
  `app/pages/showcase.vue`. The package CSS carries its own copy of some Tailwind utilities, so keeping it off every
  other page means it cannot change the builder's look.
- `/showcase` is a public, server-rendered page (no builder data on it, `noindex`). It shows glass on the Riverside pantry demo content: a call-to-action button, tabs, a card, amount presets as a button group, a switch with a slider, and an action button that confirms a sample gift (nothing is charged).
- The builder's content policy stays as it is. The glass needs `img-src data:` (icons are drawn from inline SVG into the
  canvas), which the policy already allows. It needs no `blob:` script, worker or `eval`, and no extra origin.

## Consequences

- Reduced motion is handled by the engine (springs and animations); the page works without WebGL2.
- Removing the feature is one page, one config line, two dependencies and the `vendor/liquid-glass/` folder.
- If glass should ever appear on a published site, that needs a new decision about shipping first-party script there.
- The tarballs are 0.1.0 builds of the fork; refresh them by re-packing and updating the lockfile. After the Button Group and Action Button port they also include those two components.

## Amendment (6 Dec 2026)

Spencer: the page is now the public showcase. The CT 119 edge serves it at showcase.skewstone.com (`/` redirects to `/showcase`; only that page, `/_nuxt/` and fonts reach the builder, without cookies). The banner says it is a public demo with fictional content. The vendored packages are the fork's full component library (437ae92).
