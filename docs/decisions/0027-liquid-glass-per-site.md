# 0027: Liquid Glass on published sites: a per-site toggle, hooks in the markup, one injected runtime

- **Status:** Accepted with amendments (6 Dec 2026; see [Amendments](#amendments-6-dec-2026) and [Spike findings](#spike-findings-6-dec-2026))
- **Date:** 2026-12-06

Doc only. No code changes come with this record. It builds on [ADR 0026](https://github.com/unkn0wn1/skewstone/pull/95) (the Liquid Glass preview in the builder, still an open PR when this was written).

## Context

[PR #95](https://github.com/unkn0wn1/skewstone/pull/95) shows glass in the builder's own Nuxt pages. Published sites are different, and four facts shape the answer:

- **Published pages are static HTML** ([ADR 0003](0003-static-output.md)). The only scripts are small first-party files written into the release only when a page asks for them (`header.js`, `hero.js`, `thermometer.js` in `server/services/release.ts`; the largest is `hero.js`, about 8 KB). There is no Vue on a published page.
- **The page CSP is strict and per page** (`buildCsp` in `server/services/render.ts`): `script-src 'self'`, and `style-src 'self'` plus a hash of the one inline `<style>`. `img-src` already allows `data:`.
- **Themes are CSS layers over shared markup** (`shared/themes.ts`, `themeLayerCss`; brand `theme` in `shared/brand.ts`). They own layout, colour and type.
- **People already restyle single components.** `component_settings` (migration `0012`, `server/services/components.ts`) holds CSS and default props per section type. A section can also carry its own `css` ([ADR 0019](0019-custom-css.md)). Both go through one sanitiser.

The Vue port from PR #95 cannot ship as is. It needs a Vue runtime, and it injects a `<style>` tag at run time (`packages/vue/src/core/styles.ts`), which the page CSP would block. Its stylesheet also hides the host's own surface with `!important` (`[data-glass-host][data-glass-ready]{background:transparent!important;...}`), which would beat the user's CSS. What can be reused is the **framework-free engine** (`src/components/liquid-glass/engine.ts`, `dom-snapshot.ts`), which the fork already keeps byte-for-byte with upstream (`packages/vue/engine-files.json`, SHA-256 per file).

Measured today with esbuild `--minify` on each file alone (the real bundle shares code, so the sum is an upper bound):

| Piece | Minified | Gzip |
| --- | --- | --- |
| `engine.ts` (WebGL2 engine) | 71.5 KB | 25.6 KB |
| `dom-snapshot.ts` | 14.1 KB | 6.4 KB |

So glass is roughly 30 KB gzip of script, several times the biggest script a published page loads today. That is why it must be opt-in and lazy.

## Options

| | What | For | Against |
| --- | --- | --- | --- |
| **A. Nothing** | Published sites stay as they are | Zero risk | Spencer wants it; the showcase can't show it |
| **B. Toggle + hooks + injected runtime** | One site setting. Theme components carry `data-glass` hooks. The publish step adds `glass.js` and `glass.css` only when the toggle is on | Off is byte-identical to today. Themes still own the look. Fits the existing script, CSP and rollback paths | A new first-party script and a new surface to maintain |
| **C. Ship the Vue/Nuxt components to published pages** | Hydrate Vue islands | Reuses PR #95 as is | Breaks ADR 0003, needs a Vue runtime, a CSP change and hydration on every page. Rejected |
| **D. A signed plugin** | Glass as a plugin ([ADR 0020](0020-plugins.md)) | Fits "optional" | Plugins cannot add scripts in v1, so this needs a new script capability for all plugins. Plugin templates only allow `class id aria-* role` (`shared/plugins/html-allow.ts`), so a plugin can't carry hooks. Plugins are per site ([ADR 0021](0021-multisite.md)), so every site updates on its own. Rejected for v1 |

## Decision

Take **B**. Glass is an enhancement layer. It paints the surface behind a component and does nothing else.

### 1. Who controls it

Three levels, from broad to narrow. Each can only turn glass **down**, never up.

1. **Per site (the main switch).** `brand.glass = { enabled: false, strength?, tint? }`, off by default. It sits in the brand, next to `theme`, because the brand is already pinned on each release (`brandVersionId`) and rolls back with it. It needs the same right as other brand design changes. A change rebuilds every page, as a theme change does (`queueSettingsRebuild` in `server/services/publish.ts`).
2. **Per component type**, in the same Settings > Sections form that holds the type's CSS (`app/pages/sections/index.vue`, `StyleForm.vue`): `glass` = `inherit | off`, plus `tint` and `strength`. Stored as a new nullable `glass` column on `component_settings` (additive, like `0012`), pinned on the release with `componentCss` (`stampComponentCss` / `restoreComponentCss`), and exposed on the existing `set_component_style` agent tool.
3. **Per section**, with no new field on the block: the section's own CSS can set the same variables (see 3). A real `glass` field on `StoredBlock` is possible later, but the block schema is strict, so builds from before it would reject documents that carry it (the same cost ADR 0019 accepted for `css`).

Per-block control as the only switch is rejected. It makes a site-wide look a per-page chore and spreads the runtime cost unpredictably.

### 2. The hook contract (what a theme component carries)

- The renderer adds `data-glass="button"` or `data-glass="card"` to the themed element (`.btn`, `.card`, `.tier`), **only when the site toggle is on and the type is not set to off**. Same rule as `data-sb-type` and `data-sb-css` today (`withTypeCss`, `withSectionCss`): pages stay byte-identical otherwise.
- The runtime adds `data-glass-ready` once it has drawn.
- Settings travel as three CSS custom properties on the hooked element or any ancestor: `--sk-glass` (`on|off`), `--sk-glass-tint`, `--sk-glass-strength` (0 to 100).
- Never hooked: the header and menu, the donation embed and anything about donation forms, plugin sections (their markup isn't ours), and the builder preview chrome.
- v1 starts with **two** surfaces, button and card. Tabs, badges and the impact picker come after real use.

### 3. How it fits per-component CSS, and why user CSS wins

Today's order, from `renderPageHtml` (`server/services/render.ts`), all in one inline `<style>`:

1. Theme: `THEME_CSS`, shell, block sheets, then `emitThemeCss`
2. **new:** `emitGlassCss(site)`, only when glass is on
3. Site CSS: `emitSiteCss` (`brand.customCss`)
4. Per type: `emitPluginCss` then `emitComponentCss`, scoped as `[data-sb-type="Card"] .x` (specificity 0,1,0 plus the selector)
5. Per section: `emitSectionCss`, scoped as `[data-sb-css="b_ab12"] .x`

The facts that make the guarantee mechanical:

- User CSS is **unlayered** and `@layer` is rejected by the sanitiser (`shared/css/sanitize.ts`). Anything we put in a layer therefore loses to all of it, whatever the specificity or order.
- The sanitiser does **not** reject `!important`, so a user can always out-shout us. We must never use it.

The rules, each testable:

- **`glass.css` is a static file, wholly inside `@layer sk-glass`, with no `!important`.** It only holds things nobody else sets. A browser that doesn't know `@layer` drops it and the page shows the plain theme look.
- **`emitGlassCss` (slot 2)** is the theme's own list of "when glass is ready, step the default surface aside", for example `.btn:where([data-glass-ready]){background:transparent}`. Each rule has **no more specificity than the theme rule it neutralises** (hover states included) and comes before site CSS. Equal specificity then goes to the later rule, which is the user's.
- **Strength and tint are emitted first in the type's own string** (slot 4): `[data-sb-type="Card"]{--sk-glass-strength:60;--sk-glass-tint:#...}` and then the user's text, through the same `componentCss(type, text, 'emit')` path. A user rule such as `.card{--sk-glass:off}` in the same section sits after it and wins. `data-sb-type` is added when a type has CSS **or** glass settings.
- **User paint wins at run time.** After `data-glass-ready`, the runtime reads the host's computed `background-color` and `background-image`. If either is not transparent, a user rule is painting the surface, so glass **yields**: it removes its canvas and leaves `data-glass="yielded"`. Radius is read, never set, so a user's `border-radius` shapes the glass.
- **Glass draws only behind.** The canvas is the host's first child, `position:absolute; inset:0; pointer-events:none; aria-hidden; z-index:-1` inside an isolated host. The runtime never sets `display`, `width`, `height`, `margin`, `padding`, `color` or `font`, and adds `position:relative` only if the host computes `static`. The set-up is done through the CSSOM, which the page CSP allows.
- **A layout test backs it.** For each theme, a Playwright test compares every hooked element's and its children's bounding boxes with glass off and on. Any difference fails the build.

The editor mirrors `cssCautionWarnings` (`shared/css/cautions.ts`): when a type's CSS sets a surface property on a hooked element, the form says "Glass will step aside here."

### 4. Theme colour tinting

The default tint comes from the theme's own variables, not a new palette: `--accent` for buttons, `--surface` for cards. The runtime reads the computed colour, so a brand colour override just works. `tint` (a `#hex`, or `theme`) and `strength` override that per site or per type. Ink colour is never changed, so the tint has a floor on its opacity (tuned per theme, starting near 0.7 for buttons) and each theme gets a WCAG AA contrast check on text over glass. Those numbers need confirming in the spike.

### 5. Performance, motion, fallbacks

- The engine shares **one WebGL2 context** and pauses off-screen surfaces with `IntersectionObserver`. We also cap live surfaces per page (start at 8; the rest keep the theme look) and pause on `visibilitychange`.
- **Stays on the plain theme look**, and loads nothing, when: `prefers-reduced-motion` is set (the engine freezes its springs; we go further for v1 and don't animate at all), `navigator.connection.saveData` is on, the device reports low memory or two cores or fewer, or WebGL2 is missing or the context is lost.
- Before glass is ready, and in all those cases, the page is exactly today's page. Glass can only fail to appear. It can't fail the page.
- **Budgets to prove before it's offered** (targets, not measurements): no added long task over 50 ms after load on a mid-range Android phone, no layout shift, LCP unchanged, and a battery check on a scrolling page. The PR #95 preview is the place to measure.

### 6. Size, loading and CSP

- `glass.js` and `glass.css` are written into the release only when a page references them, exactly like `header.js` (`needsGlassJs` on the collector, a `src="/glass.js"` check in `release.ts`, `writeNew`). Two `location =` blocks go into `deploy/nginx.conf.template` (and the test in `tests/skewstone-nginx.test.ts`).
- The page loads a tiny `<script defer src="/glass.js">` loader (a few KB, not measured yet). It decides on the fallbacks above, then pulls the engine chunk when the first hooked element nears the viewport, using `requestIdleCallback` and `IntersectionObserver`. Pages without a hooked element in view never fetch the 30 KB.
- **CSP: no change.** Same-origin script and CSS files fit the existing `'self'` entries. Glass needs no `blob:`, worker, `eval` or extra origin, and `img-src data:` is already allowed. Two things must hold: nothing creates a `<style>` tag or sets a `style` attribute through markup (CSSOM only), and the engine is checked for this in the spike. `buildCsp` stays the one place that decides the policy.

### 7. Core setting, not a plugin

Glass is a first-party feature of the publish step, like the header script. It is not installable and not signed per site, so there is no plugin trust path, no per-site upgrade, and no change to what plugins may do (see Option D). Plugin sections are simply outside v1. If plugins later need glass, the answer is a hook the renderer adds around a plugin type from `component_settings`, never a script from the plugin.

### 8. Upstream sync and the maintenance line

- **Upstream owns** the engine and shaders. The fork's `upstream-sync.yml` and `engine-files.json` keep them byte-for-byte.
- **We own**, and keep small: the framework-free hook runtime (attach, yield check, fallbacks, caps; a new package in the fork beside `packages/vue`), `glass.css`, `emitGlassCss`, the hooks in `render.ts`, the settings and their pinning.
- Skewstone consumes a **built, vendored artifact** with its SHA-256 pinned in the repo and checked by a test, the same way PR #95 vendors tarballs. An upstream bump is a PR that updates the artifact and runs the layout, CSP and size tests. No automatic upgrades.
- **How we avoid becoming a component library:** two surface kinds in v1, a closed list of hookable elements (data in one table in `shared/`), no per-component glass variants, no new props on blocks, and no glass-specific block types. A third surface needs its own short ADR addendum. Upstream components we don't use (menus, dialogs, search, toasts) stay out.

### 9. How a theme opts in

`shared/themes.ts` gets one optional field per theme: `glass: { surfaces, css }`, where `css` is that theme's `emitGlassCss` list. A theme without it ignores the toggle (the setting shows as unavailable). `default` goes first; `showcase` follows. A theme-level test runs the layout test, the contrast check and the "off is byte-identical" check.

### 10. Rollback and kill switch

From fastest to most thorough:

1. **Replace `glass.js` with a no-op file** (or an nginx `location = /glass.js` that returns an empty body). Pages already fall back to the plain look. This is fast but bound by the file's cache time (browser 300 s, edge 3600 s in `nginx.conf.template`), so purge by cache tag.
2. **Turn the site toggle off.** Rebuilds the site with no hooks. Also fixes a bad `strength` or `tint`.
3. **Roll back the release.** The toggle (in the brand) and the type settings (in the manifest) are both pinned, so a rollback brings the old look back exactly.
4. **Operator flag `SKEWSTONE_GLASS=off`.** The renderer then emits no hooks for any site at the next rebuild. For a bad engine release that affects everyone.

## Consequences

- Off is byte-identical to today, so adopting this changes nothing for sites that don't turn it on.
- Builds from before this reject brand or component documents that carry `glass` (strict schemas), the same trade ADR 0019 made. A rollback across the feature boundary has to be a release rollback, not a manual edit.
- A new brand field, a new `component_settings` column, new release assets, two nginx locations and a new package in the fork. All additive, each with a test.
- Glass is a visual extra. The CSS look is the real design and must keep passing on its own.
- Cost we accept: 30 KB gzip for sites that turn it on, and a surface of our own to keep working as upstream moves.

## Spike findings (6 Dec 2026)

A real published page (Hero with a photo, a three-card CardGrid, an accent CallToAction) rendered by the real renderer, served with its real CSP header, measured in headless Chrome with WebGL2 (SwiftShader). Three variants: off, the engine, and a CSS-only look (`backdrop-filter` plus a translucent fill).

- **CSP:** no violations in any variant, and no CSP change is needed. The engine path sets styles only through the CSSOM (`element.style.x = ...`), which `style-src` does not govern. `dom-snapshot` builds SVG `data:` images, already allowed by `img-src data:`. The Vue wrapper's runtime `<style>` injection and its `!important` sheet are not used on published pages.
- **Bytes:** a glass page loads about 40 KB gzip more (a 1.4 KB loader, then the engine, about 103 KB minified). Off pages load nothing new. CSS-only costs about 170 bytes of HTML.
- **Layout:** every box (sections, headings, text, buttons, cards, images) is identical with glass on and off, at 1440 and 390 wide. Kept as an end-to-end test.
- **Fallbacks:** with reduced motion, and with WebGL off, the loader never fetches the engine and the theme look stays as is.
- **Look:** the hero and accent CTA buttons read clearly as glass. Clear-glass cards on a flat paper background show streaky refraction edges. The CSS-only look is almost indistinguishable from off on flat backgrounds, because there is little behind it to blur.
- **CPU (mobile, 4x throttle, headless SwiftShader):** off and CSS-only spend 84 to 110 ms on main-thread tasks with no long tasks. The engine adds about 1.1 to 1.4 s of task time with long tasks up to about 0.5 s. Profiling puts most of it in software-GPU artefacts (canvas readback, texture upload, context creation). Mounting is lazy, staggered one host per idle callback, and capped at 12 live hosts.
- **Recommendation:** keep the engine. No blocker was found, and CSS-only shows no real benefit. Before turning glass on for a big site, check on a real mid-range phone; card glass tuning is a follow-up.

## Amendments (6 Dec 2026)

Spencer's answers to the open questions, and what changed when it was built:

1. **Size:** about 30 to 40 KB gzip of lazy script is acceptable. Spike done (above): the engine stays.
2. **Controls:** v1 is on/off plus a tint per component type. `strength` is deferred. Per type, `component_settings.glass` holds `{off?: true, tint?: '#rrggbb'}` (migration `0014`), and a release pins it as `manifest.componentGlass` only when set.
3. **Who:** turning glass on, and any per-type change, is admin only. The toggle lives in **site settings** (`glass.enabled`, under `settings.manage`), not the brand, because `brand.edit` is an Editor right since the ADR 0019 amendments. A new action `glass.manage` (admin) gates the per-type change. A release pins `manifest.glass = {enabled: true}` only while it is on, so off manifests are unchanged.
4. **Per section:** `--sk-glass: off` in the section's CSS is enough. No block field.
5. **Hooked types (closed list):** Hero, VideoHero and CallToAction buttons (`data-glass="button"`), CardGrid cards (`data-glass="card"`; buttons inside a card are not hooked).
6. **Runtime:** a small hook runtime lives in skewstone (`glass/runtime`: `glass.js` loader, `glass-engine.js`, `glass.css`). It is bundled from the fork's framework-free core at a pinned commit by `scripts/glass-build.mjs`, with SHA-256s recorded in `server/theme/glass-assets.generated.ts`. The loader gates on reduced motion, reduced transparency, Save-Data, low-end devices and WebGL2, and loads the engine when a hook nears the viewport.
7. **Cascade:** `glass.css` is entirely in `@layer sk-glass`, so any unlayered user rule beats it. The theme's own surface steps aside through `GLASS_STEP_ASIDE_CSS`, rules that mirror the theme's selectors with `:where([data-glass-ready])` appended: same specificity, emitted after the theme and before the site, type and section CSS, so ties go to the user. No `!important`. At run time glass also yields if the user's CSS still paints a background. Per-type tints go before the type's own CSS, so a type or section can override `--sk-glass-tint`.
8. **Kill switch:** the operator flag is `SITEBUILDER_GLASS=off` (the existing `SITEBUILDER_` prefix), not `SKEWSTONE_GLASS`. Item 3 of section 10 reads "the toggle (in site settings)".

## Addendum: glass across a whole site (6 Dec 2026)

Spencer asked for glass on every page of the showcase, so the closed list in amendment 5 grows. It is still closed,
and every hook is still opt-in through the site toggle.

1. **Hooks (`GLASS_HOOKS` in `shared/glass.ts`):** Hero, VideoHero and CallToAction buttons; CardGrid cards; the
   Numbers strip as one card (`.stats`, not each figure); the DonationEmbed box (`.donate-box`); Gallery photos as
   lenses (`picture` in `.gallery`); Testimonials plugin quotes (`li` in `.testimonials`); and the header part's
   call-to-action (`SiteHeader`, `.cta-btn`, not the hidden layout copy). Rules match a class, or a tag under a
   parent or ancestor class. Nothing inside a card or a lens is hooked.
2. **Kinds:** `button` (tinted with its own fill), `card` (frosted: the fork's GlassCard optics, tinted with the
   fill it steps aside from, the rim redrawn by the engine) and `lens` (a clear overlay inside the photo, so the
   photo is part of what the glass bends; it fades out while the photo zooms on hover).
3. **Step-aside:** cards now give up only their fill; borders and shadows stay the theme's. Plugin surfaces step
   aside right after the plugin CSS (`GLASS_PLUGIN_STEP_ASIDE_CSS`), only on pages that hook that plugin. The glass
   CSS reserve grows to 1,280 bytes.
4. **Header:** `SiteHeader` is not a section type, so it has no Sections row; it follows the site toggle, and a
   site can still opt out with `.site-header{--sk-glass:off}` in site CSS. The sticky header uses the engine's
   static snapshot, refreshed when scrolling stops.
5. **Limits:** up to 24 surfaces per page draw (all share one WebGL context); hidden ones (a breakpoint copy) are
   skipped.

## Second addendum: every component (6 Dec 2026)

Spencer asked for glass on every component of the showcase. Added to `GLASS_HOOKS`: TextAndImage and
StoryBeforeAfter photos (lenses), FAQ items and Gift tiers plugin items (cards), and in the site parts the logo pill,
the phone menu button and menu drawer (header) and the footer logo (and social buttons when a footer has them).

- **Tinted surfaces keep a painted fill instead of yielding.** Tinted glass reads the fill that wins, the user's
  included, as its tint, so a plain colour is still the user's. A background image still makes glass yield, and
  `--sk-glass: off` is still the opt-out. Clear glass still yields to any fill.
- **Left off on purpose:** desktop nav links (plain text links; pills on each would compete with the call to
  action), the site banner (no visible change for its CPU cost), hero headings and text (body text over a photo),
  links and controls inside a card or the donation box (no glass in glass), the match thermometer, quotes,
  eyebrows and footer columns (no surface of their own: glass would sit flush on the text, and adding padding would
  move the layout when glass mounts), team portraits (the radius is on an inline image; a lens would need a layout
  change), and CSS-drawn badges such as "Suggested" (pseudo-elements cannot host a canvas).
- The glass CSS reserve grows to 2,048 bytes.

## Open questions

- Real-device CPU check on a mid-range phone before turning glass on for a large site.
- Card glass tuning on flat backgrounds (frost or tinted material), and whether `strength` is wanted after all.
