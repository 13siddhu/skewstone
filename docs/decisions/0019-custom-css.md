# 0019: Custom CSS

- **Status:** Accepted
- **Date:** 2026-11-22

## Context

The principles used to say the AI never writes CSS. People still need a small way to adjust a section, or the whole site, without a new theme. Number 0017 was never used. This record is 0019 so that gap stays visible.

Roles in this app are a minimum-role ladder, not per-person grants. An action allowed for admins cannot be handed to one approver.

## Decision

- **Author text on the block.** A section stores `css` beside `props` (at most 8 KB), not inside `props`. The brand stores site-wide `customCss` (at most 32 KB). Old documents without the field stay valid. The schema version does not change.
- **One sanitiser, twice.** The text is checked on save (a rejection names the line and column and does not echo the source) and again when the page is rendered. Section CSS is prefixed with that section's id at render, including keyframe names. The stored text is not rewritten, so duplicating a section copies the author's text and the new id is applied only at render. Site CSS is not prefixed.
- **`design.css` is admin only.** It covers section CSS and the brand sheet. Because roles are a ladder, an approver cannot be given it.
- **Agents may draft section CSS only.** The gateway tool is `set_block_css` (rule action `edit_css`). It always needs a person, after any deny rule and the floor, and before always-allow and publish rules, including a rule whose actions are `"*"`. A deny rule refuses the draft. Presets do not publish it. `get_page` returns the author's text. Site-wide agent CSS is deferred: there is no tool. The builder assistant still has no CSS tool (`write_css` stays a never-tool).
- **Style order.** Theme CSS, then shell CSS, then site CSS, then each section's CSS. Site CSS is published and rolled back with the brand.

## Consequences

- A build from before this feature rejects documents that contain `css` or `customCss`, because the block and brand schemas are strict. Old documents without those fields stay valid. Rollback of the app, not of a published release, is the risk: the HTML already built does not need the new fields.
- Approving or publishing a review that changes section CSS or brand `customCss` needs an admin (`design.css`).
- Removing a whole section that has custom CSS counts as a CSS change. It cannot auto-publish. A person reviews it, and an admin (`design.css`) approves it, which the approval gate already required. Removing a section that has no custom CSS is still an ordinary section removal and can publish under an `edit_sections` rule. Changing the CSS text cannot auto-publish.
- `position: fixed` is allowed. It can cover the page. The review shows a line diff and a warning. The prefix does not stop a fixed box inside the section from painting over the rest of the viewport.
- The gateway decision order in [ADR 0018](0018-agent-gateway.md) gains the custom-CSS step. The current order is in [agent-gateway.md](../agent-gateway.md#rules).

## Amendment, 2 December 2026: CSS is gated at edit time only

Superseded: the publish-time CSS gate, "approving or publishing a review that changes CSS needs an admin", "a person always approves agent CSS", and the "removing a section with CSS cannot auto-publish" rule. See [ADR 0005](0005-rollback-and-approval.md).

- **Writing** or clearing custom CSS (section CSS or the brand sheet) needs `design.css` (admin, or the operator), for every principal: a human, the assistant (which still has no CSS tool) and an agent token alike. Section CSS is checked by `assertMayWriteCss` in the core (`pages.ts`); the brand sheet is written with `brand.edit`, which is admin as well. So a token whose owner is not an admin is refused with `forbidden`, exactly as that owner would be in the builder.
- **Publishing** needs only the right to edit the thing. There is no second CSS check at publish time and `css-gate.ts` is deleted.
- An agent's `set_block_css` drafts section CSS if its owner may, and its change publishes like any other.

## Amendment, 2 December 2026 (evening): CSS follows the parent edit right

Decided by Spencer (2 Dec 2026, 18:20 BKK): if someone can edit a component, they can edit any CSS on that component.

This supersedes "design.css is admin only" in the Decision, and the earlier "Writing or clearing custom CSS needs design.css" amendment.

- **Section CSS** follows `page.edit`. A publisher, an editor, an admin, the assistant and an agent token can all write or clear it, because they can all edit the section. `assertMayWriteCss` and the separate `design.css` action are gone. The text is still checked on save (line and column, no echo) and again at render. `update_props` still cannot smuggle a `css` key.
- **Brand (site-wide) CSS** follows `brand.edit`, which stays Admin (and operator). `customCss` is a field of the brand document; there is no extra CSS permission on top. An editor is refused when they try to change the brand, CSS included.
- **Plugin CSS** is unchanged: `plugin.configure` (Editor and up).
- An agent's `set_block_css` drafts section CSS if its owner may edit the page. Site-wide CSS stays `edit_brand`.

## Amendment, 2 December 2026 (later evening): brand.edit is Editor

Decided by Spencer (2 Dec 2026, 18:34 BKK). This updates the previous evening amendment only on who may edit the brand.

- **Brand (site-wide) CSS** still follows `brand.edit`, and `brand.edit` is now Editor and up. A publisher is refused; an editor can write and publish it.
- **Section CSS** is unchanged: it follows `page.edit`.

## Amendment, 7 December 2026: site CSS may load an uploaded WOFF2

`@font-face` stays rejected in section, plugin and type CSS. In site CSS only, `@font-face` is allowed when every `src` `url()` is an uploaded file at `/media/med_<id>.woff2`. Remote URLs, `/fonts/…`, data URLs and other media files are still rejected. `font-src` stays `'self'`. `</style>`, `@import` and the other scans are unchanged. The generic `url()` rule for images is not widened.
