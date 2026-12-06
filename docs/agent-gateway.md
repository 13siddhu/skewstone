# Agent gateway

Let an AI assistant read this site and change it, safely. It can fix a phone number, take a link down at 3am, or add a paragraph to the privacy policy, as the person whose token it is, with exactly that person's access and no more.

- Why and how it is built: [ADR 0018](decisions/0018-agent-gateway.md)
- Phases and what is built: [agent-gateway-plan.md](agent-gateway-plan.md)
- Every tool, input field and error, as the AI reads it: [agent-gateway-tools.md](agent-gateway-tools.md) (generated)
- REST description: [agent-gateway-openapi.json](agent-gateway-openapi.json) (generated; also served at `/agent/v1/openapi.json`)

## The short version

1. The AI connects with a **token** made for a person (you, or an admin on your behalf, under Your account or Settings, Users). The token acts **as its owner**, with exactly the owner's access: whatever the owner can see and edit, the AI can draft and publish. No more, and (unless you add a deny rule) no less.
2. Every edit it makes is saved as a **draft inside a change**. The live site does not move.
3. It asks for a **preview**: exactly what differs.
4. It then **publishes**. There is no approver, no review queue and no "ask a person" outcome. The API enforces access and nothing else.
5. Everything is in the **audit log** (actor, and `via: "token"`), and any change can be **undone in one call**.
6. **Process is hinted, never enforced.** The tool descriptions and the server instructions suggest good practice (show the person a preview and get a yes before publishing several pages, a delete or a bulk edit). They are suggestions. The responsibility sits with the person the token acts for.
7. Some things are **never** open to an agent: donation forms and embeds, form bindings, the theme, code, and settings other than the AI personality. A draft token may propose a new personality, and a person approves it. Section CSS needs the same right as editing the section (`page.edit`). Site-wide CSS is `edit_brand` (`customCss`) and needs `brand.edit`.

## Turn it on

It is off by default. The routes answer 404 until you set:

| Variable | Meaning |
| --- | --- |
| `SITEBUILDER_AGENT_GATEWAY=1` | Switch the gateway on (REST at `/agent/v1`, MCP at `/agent/mcp`). |
| `SITEBUILDER_AGENT_ACCESS=bypass` | Make the app's own Cloudflare Access check skip `/agent/`. Only needed if the builder is behind Access. See below. |
| `SITEBUILDER_AGENT_ALLOWED_ORIGINS` | Optional comma list. If set, a browser request from any other origin is refused. Servers and command-line tools send no origin and are not affected. |

The gateway never uses cookies and never accepts a browser login. Only a bearer token works.

### Cloudflare Access

The builder host is behind Cloudflare Access ([ADR 0007](decisions/0007-single-site-install.md)). Access cannot sign in an AI connector, so the agent path needs its own way in. Pick one.

**A. A bypass for one path (simplest).**

1. In Cloudflare Zero Trust, Access, Applications, add a *self-hosted* application for your builder hostname with the path `agent` (for example `builder.example.org/agent`).
2. Give it one policy: action **Bypass**, include **Everyone**.
3. Leave the existing application for the whole host as it is. Cloudflare uses the most specific application, so only `/agent` is open and everything else stays behind Access.
4. Set `SITEBUILDER_AGENT_ACCESS=bypass` on the builder, so the app's own Access check agrees.
5. Check with curl that `https://builder.example.org/agent/v1/site` answers `401` (token needed, not an Access page) and `https://builder.example.org/api/v1/pages` still answers an Access sign-in.

**B. Its own hostname.** Point a second hostname (for example `agent.example.org`) at the same server, and give that hostname a Bypass policy (or no Access application). Only `/agent/` is useful there.

Bypass switches off Cloudflare's Access logging for those requests. The protection for `/agent/` is then the token, its rules, the rate limits and the audit log in the builder, so keep tokens narrow and expiring. If your client can send custom headers, a Cloudflare *Service Auth* policy with a service token is stronger than Bypass: it needs the extra headers `CF-Access-Client-Id` and `CF-Access-Client-Secret`, which most AI connector screens cannot send, so it is not the default.

## Make a token

### Tokens belong to people

Every token has an **owner**, a person, and acts as them with **their role on that site**, no more: an editor's token can do what the editor can, and a deactivated person's tokens stop working. Making one is a person's job, in the builder:

- **Your account** (click your name in the left rail): issue, regenerate or revoke your own tokens.
- **Settings, Users, AI access** next to a person (admins): issue, regenerate or revoke a token for anyone, for example when someone asks for access for their own AI.

**Regenerate** gives the same token (name, access, rules, limits) a new secret and the old one stops at once; it also clears the "last used" mark. The secret is stored only as a hash, so it can never be shown again: it appears once, as a ready-made Claude Code setup line, and if it is lost the fix is to regenerate. Issue, regenerate and revoke are audit events (`agent.token.regenerated`, `agent.token.revoked`, and so on). Settings, Agents still shows the activity and the changes, each labelled "token (person)", and its Tokens tab is where rules, limits, expiry and pausing are set (its Make a token button makes one for you, with all the options). A token cannot issue or regenerate tokens, because the secret would reach the AI.

On a multisite install a token lives in one site's database. Use it on that site's address (below); on any other site it gets `401`, which does not reveal whether the site exists.

### Token details

A token has an **owner** (a person; the token acts as them), an **access level** (`read` or `draft`), **rules**, optional **expiry** and **IP allow-list**, and **rate limits**. The secret starts `sbt_`, is shown once, and is stored only as a hash. The allow-list is checked against the last `X-Forwarded-For` entry. The shipped nginx overwrites that header with `$remote_addr` after Cloudflare real-ip (`deploy/cloudflare-real-ip.conf`) and clears `CF-Connecting-IP`. The app does not read `CF-Connecting-IP`. Anyone who runs without that nginx must overwrite `X-Forwarded-For` the same way. Appending, or trusting `CF-Connecting-IP` in the app, is not what this build does.

From the command line, on the server:

```bash
npm run agent-token -- presets
npm run agent-token -- create --name "Claude, emergencies" --preset takedown --days 90
npm run agent-token -- create --name "Claude, copy edits" --preset copy-editor --admin you@example.org
npm run agent-token -- create --name "Reader" --preset read-only
npm run agent-token -- list
npm run agent-token -- revoke agt_...
npm run agent-token -- pause-all     # the kill switch for every token
npm run agent-token -- resume-all
```

Or by the API (signed in, with the usual `Origin` header): `POST /api/v1/users/:id/tokens` issues a token for a person (an admin for anyone, a person for themselves; optional `name` and `access`), `POST /api/v1/agent/tokens/:id/regenerate` makes a new secret, `DELETE /api/v1/agent/tokens/:id` revokes. `POST /api/v1/agent/tokens` (admins) takes `{ "name", "access", "rules", "expiresAt", "ipAllow", "limits", "ownerUserId"? }` for the full set of options. Rules and limits are also on Settings, Agents (`app/pages/settings/agents/`).

### Presets

| Preset | Access | What it may do |
| --- | --- | --- |
| `read-only` | read | Nothing. It cannot change anything. |
| `drafts` | draft | Whatever its owner may do: draft and publish. No extra limits. |
| `takedown` | draft | Take links down and undo its own changes. Every other kind of change is refused (deny rules). |
| `copy-editor` | draft | Words and links on pages. No sections, no new pages, and no CSS, menu, banner, header or footer (deny rules). |

### Rules

A token's rules can only **narrow** it. There are no publish rules, no review outcome and no always-allow: access is the only gate, and the owner's access is the ceiling. A rule is a plain object:

```json
{
  "id": "no-menu",
  "label": "Leave the menu alone",
  "actions": ["edit_menu"],
  "targets": { "siteParts": ["menu"] },
  "result": "deny"
}
```

- **actions**: any of the list below, or `"*"` for all.
- **targets**: leave out for everything. `pageTemplates` (page type keys), `pagePaths` (`/exact` or `/folder/*`), `siteParts` (`header`, `footer`, `menu`, `banner`). Page targets and site-part targets are alternatives: a rule with only `pagePaths` does not match the menu.
- **result**: `deny` (refused, when the draft is made, and counted as a blocked attempt). Old `publish` and `review` rules, and their `limits`, still parse so saved data loads, and are dropped on save. They do nothing.

| Action | Used by | Meaning |
| --- | --- | --- |
| `edit_text` | `edit_text`, `insert_rich_text` | Change words in existing text. |
| `remove_link` | `remove_link` | Take links out. The words stay, or the button or menu item goes. |
| `add_link` | `replace_link` | Add a link, or point one somewhere new. |
| `edit_sections` | `edit_component`, `add_component`, `remove_component`, `move_component` | Anything beyond plain text. |
| `edit_css` | `set_block_css` | Change custom CSS on a section. Needs the same right as editing the section (`page.edit`), like everyone. Site-wide CSS is `edit_brand`. |
| `edit_page_details` | `set_page_details` | Title, address, search settings. |
| `create_page` | `create_page`, `create_pages` | New pages, one or many in a change. |
| `edit_menu` | `remove_menu_item`, `add_menu_item`, `rename_menu_item`, `set_menu_item_tile` | Menu items. Photo tiles only on a sub-item of the draft header's menu, and only while that header is mega. |
| `edit_banner` | `set_banner` | The site-wide banner. |
| `edit_footer` | `set_footer` | Footer words, contact details, social links, tagline, layout, links menu, legal menu, charity number. Not its colours or logo. |
| `edit_header` | `set_header` | The small header link, whether the header is see-through over the hero, and the heart on the existing Donate button. Not that button's words or target, and not colours or the logo. |
| `undo_change` | `undo_change` | Undo a change the token made. |

`list_media`, `import_media`, `get_media_import` and `set_alt_text` need no rule: the media library is open to any token with draft access (decided 21 Nov 2026). A photo is only live once a published page uses it. Imports run in the background: `import_media` returns an `import_id`, and `get_media_import` says when it is done.

**How a call is decided**, in this order (`shared/agent/rules.ts`):

1. The **core** checks the owner's access (`can`) in the same service every other caller uses. A token never has more than its owner.
2. A matching `deny` rule refuses it. This happens when the draft is made, not at publish time.
3. The standard submission checks (blocking problems such as missing alt text) apply to everyone who publishes, human, assistant or token alike.

There is nothing else: no floor, no money-section rule, no custom CSS publish gate, no always-allow. A change that touches a money section, several pages, or the page someone else is part-way through publishes exactly as it would from the Publish button (a page publishes its whole current draft). Hints in the tool descriptions suggest a preview and a yes for such changes. They are not checked.

`set_block_css` is the tool that drafts section CSS (action `edit_css`). `get_page` returns `custom_css` on every section, and `css` (the author's text, not the prefixed copy) when that text is not blank. Site-wide CSS is `edit_brand` (`customCss`). The builder assistant still has no CSS tool.

Each tool declares its action, so "take this link down" is `remove_link` even when it removes a menu item.

**Nothing is off limits to a token that its owner can do.** A token can add, edit and remove donation forms, embeds and bound props exactly as its owner can, and a deny rule is how an owner closes any of that. `get_site` returns `good_practice` suggestions (preview before a big change, take care with donation forms and embeds) and `can_update` / `cannot_update`, the areas its owner's role allows. They are suggestions, not enforced. Theme, settings, users, tokens, plugins and site-wide code have their own "Manage the site" tools, which do what the builder does for the owner and nothing more.

## Connect a client

The MCP address is `https://<host>/agent/mcp` and the token goes in an `Authorization: Bearer sbt_...` header. On a multisite install, another site's address is `https://<host>/agent/s/<slug>/mcp` (REST: `/agent/s/<slug>/v1`); the first site keeps `/agent/mcp`. The setup line in the builder already has the right one for the site you are on.

**Claude Code**

```bash
claude mcp add --transport http sitebuilder https://builder.example.org/agent/mcp \
  --header "Authorization: Bearer sbt_..."
```

**Locally while developing.** Seed once (`SEED_SAMPLE_PAGES=1 npm run seed`), make a token (`npm run agent-token -- create --name Local --preset takedown`), and start the app with `SITEBUILDER_AGENT_GATEWAY=1 SITEBUILDER_ALLOW_NO_ACCESS=1 npm run dev` (or the built server, `node .output/server/index.mjs`; it needs the same two variables and the same `SITEBUILDER_DB_PATH` as the token command, if you set one). Then:

```bash
claude mcp add --transport http sitebuilder-local http://localhost:3000/agent/mcp \
  --header "Authorization: Bearer sbt_..."
```

**A client configured by JSON** (Cursor and similar):

```json
{ "mcpServers": { "sitebuilder": { "url": "https://builder.example.org/agent/mcp", "headers": { "Authorization": "Bearer sbt_..." } } } }
```

**claude.ai and ChatGPT connectors.** These screens normally use OAuth. **A bearer token is the supported way for now and OAuth (phase 4) is deferred** (decided 20 Nov 2026, see [ADR 0018](decisions/0018-agent-gateway.md#update-20-nov-2026)). As of this writing Claude's custom connectors can send a fixed header (choose *No sign in*, then add `Authorization: Bearer sbt_...` under Request headers), but that is a beta for some organisations only. Check what your plan shows. Until OAuth is built, the reliable options are Claude Code, a client that accepts headers, or REST.

**MCP Inspector** (to read exactly what an AI sees): `npx @modelcontextprotocol/inspector`, choose *Streamable HTTP*, enter the URL and the header.

**REST** (scripts, other tools):

```bash
curl -s https://builder.example.org/agent/v1/site -H "Authorization: Bearer sbt_..."
curl -s "https://builder.example.org/agent/v1/links?url=https%3A%2F%2Fold-partner.example.org%2F&match=domain" -H "Authorization: Bearer sbt_..."
curl -s -X POST https://builder.example.org/agent/v1/edits/remove-link -H "Authorization: Bearer sbt_..." -H "content-type: application/json" \
  -d '{"url":"https://old-partner.example.org/","match":"domain","everywhere":true,"expected_matches":5,"reason":"Owner asked at 3am to take the old partner down."}'
```

### Tool groups

To keep a model's context small, MCP `tools/list` shows only the **content** tools by default: reading the site, drafting, publishing and undoing changes to pages, menus, banner, header, footer and media. That is about 35k tokens instead of about 62k for every tool (measured at 3 characters a token, the cautious figure in `shared/agent/context-budget.ts`). The site-management tools are in four more groups:

| Group | What it has |
| --- | --- |
| `site_admin` | Settings and domain, secrets (write-only), AI personality, alerts, mail, users and roles, tokens, audit log, memory, backups, job status, operator status |
| `design` | Brand, theme and site-wide CSS, page types |
| `plugins` | Install, enable, configure and remove plugins |
| `site_ops` | Redirects, embeds, deleting and restoring pages, versions, media deletes, new menus and banners, releases and rollback |

Two ways to get them:

- **In the address.** Connect with `https://<host>/agent/mcp?tools=all`, or name groups: `?tools=site_admin,design`. Content is always included. Use this for an agent whose job is site administration.
- **On request.** With some groups hidden the list also has `load_tools` (no arguments: the groups and their tool names; with `groups`: the full description and schema of each tool) and `call_tool` (run any tool by name with its arguments). Clients that let a model call a tool by name can call it directly too.

Listing is not a permission. A hidden tool is callable, and a listed one still checks the owner's access, deny rules and rate limits. REST and the OpenAPI file always have every tool.

### What the AI is told

On connect the MCP server sends instructions, and offers:

- **Tools**: 102 of them, each with a long description (what, when, when not, before, effect, permission, returns, errors, example) and a full input schema with a description and example on every field.
- **Resources**: guides at `sitebuilder://guide/overview`, `tools`, `rules`, `content-model`, `markdown`, `errors`, and `sitebuilder://you` (its own live permissions).
- `get_site.personality` and `sitebuilder://soul` are the tone of voice. `update_soul` replaces it, as the owner would on Settings, AI personality. It does not change what the token may do. Other settings have their own tools (see Managing the site).
- **Prompts and recipes**, with the same text as resources at `sitebuilder://recipe/<name>`: `take_a_link_down`, `update_policy_text`, `change_words`, `edit_a_section`, `create_a_page`, `publish_or_ask`, `undo_a_change`, `menu_and_banner`, `when_you_are_refused`.

All of it is reproduced in [agent-gateway-tools.md](agent-gateway-tools.md) so a person can read what the AI reads.

## AI personality

A token whose owner may manage settings (an admin or an operator) changes the personality with `update_soul` (`POST /agent/v1/soul`). Send the full text and a reason. It applies at once, exactly like a save in the builder, and is audited as `settings.soul.updated` with the token. The text is not copied into the audit log. Read tokens, owners who are not admins and tokens with an owner deny rule on `manage_settings` (or an unscoped deny of every action) are refused. A deny scoped to some pages or parts does not apply.

Proposals made before 2 December 2026 can still be approved or rejected on Settings, AI personality, or with `POST /api/v1/settings/soul/proposals/:id/approve` and `/reject`. Nothing creates new ones, and `get_site` no longer has a `soul_proposal` field.

## Plugins

Plugin rights follow the owner's role (ADR 0005, fourth amendment). A token whose owner is an editor or up lists plugins with `list_plugins`, edits their settings with `save_plugin_settings` and the site's plugin CSS with `set_plugin_css`. A token whose owner is an admin also installs a declarative plugin with `install_plugin` (`POST /agent/v1/manage/plugins/install`) or `install_plugin_from_repository`, switches it on or off with `set_plugin_enabled`, and removes it with `remove_plugin`. Files are text only (json, html, css, svg, js), at most 32 files and 512 KiB. The install goes through the same check as a person's upload and is marked "Self-installed". A self-installed package that ships scripts returns `needs_trust` until `trust_scripts` is true. With the site default, the installer confirms external addresses with `confirm_origins`. When that setting is off, a plugin that asks for outside origins waits for an operator, as it does for a person (`decide_plugin` decides it, for an operator owner). Plugin blocks are ordinary sections for a token. `propose_plugin` no longer exists.

## Managing the site

The "Manage the site" tools do what an owner can do in the builder, as that owner: settings and domain, secrets (write-only), alerts, mail, users and roles, tokens, brand and site-wide CSS, page types, plugins, redirects, embeds, deleting and restoring pages, versions and media, releases and rollback, audit log, memory, backups and, for operator owners, system status. Each calls the core service with the owner's actor, so the owner's role is the limit: a token whose owner is an editor is refused the admin tools exactly as that editor is in the builder. The only narrowing is the owner's deny rules (`manage_settings`, `manage_users`, `manage_tokens`, `manage_brand`, `manage_plugins`, `manage_redirects`, `manage_pages`, `manage_media`, `manage_backups`, `manage_memory`, `rollback_site`, `read_audit`, `operator`), the rate limits and auto-pause.

Descriptions carry "good practice, not enforced" hints for destructive or security-sensitive tools (show the person what will change first). Nothing checks them.

Create a publisher and mint their token (REST; MCP takes the same arguments with `tools/call`):

```text
POST /agent/v1/manage/users/invite   {"email":"pub-bot@example.org","name":"Pub Bot","role":"publisher","active":true,"reason":"..."}
POST /agent/v1/manage/tokens/create  {"name":"Pub Bot AI","owner_user_id":"<user.id>","expires_in_days":90,"reason":"..."}
  -> { "token": {...}, "secret": "sbt_..." }   (shown once)
POST /agent/v1/manage/tokens/rotate  {"token_id":"agt_...","reason":"..."}   -> new secret once, old one stops
POST /agent/v1/manage/tokens/revoke  {"token_id":"agt_...","reason":"..."}
```

Kept on purpose:

- **Secrets are never returned.** `write_secret` and the alert signing secret are write-only. Alert addresses come back as the host only. The `agent.tool` audit event keeps the tool name and reason, never the input.
- **Tokens mint tokens (7 Dec 2026).** A token acts with its owner's full rights, minting included. An admin or operator token can `create_token` (for itself or another active user) and `rotate_token`, and gets the new secret back once. It can never mint above itself: the owner's role must be at most the caller's (operators only for operators), a read-only token makes only read-only tokens, the caller's deny rules and address list carry over, and the new token expires no later than the caller. Minted tokens expire after 90 days unless `expires_in_days` says otherwise (`null` for never). `invite_user` with `active: true` makes an account that is active at once (no password, no invite email) so it can own a token straight away. Every step is audited with the acting token. Publisher and editor tokens cannot mint.
- **Keep minted secrets out of training data.** Minted secrets come back in the AI's reply, so they sit in the chat history and in the AI provider's logs. Run agents that hold an admin or operator token on a provider or plan that does not train on your chats and keeps little or no data (zero data retention where offered), give minted tokens an expiry, and rotate or revoke one if a chat may have leaked.
- **A token cannot change its own access, rules, limits, expiry or address list, or un-pause itself,** because that would undo the owner's deny rules. It can pause or revoke itself.
- **Backup restore** stays the offline `npm run backup -- restore` step. `create_backup` and `list_backups` work.
- **Undoing someone else's change regardless of its rules** (`adminUndoChange`) stays a person's action. A token undoes its own changes with `undo_change`.
- **Core rules that bind everyone**: only an operator grants the operator flag, demo-mode limits, and the last-admin rule.

## The 3am takedown, as it looks

> *You, in Claude:* "The partnership with Old Partner ended tonight. Take every link to old-partner.example.org off the website."

1. `get_site`: what the token may do (its owner's access, minus any deny rules).
2. `find_links` with `match: domain`: "7 links on 4 pages, plus the footer and the menu."
3. `remove_link` with `everywhere: true`, `expected_matches: 7`: one change with a diff for 4 pages, the footer and the menu. Words stay; buttons and menu items go. One link is the required button of a call-to-action, so it is listed under `could_not_remove` and the AI offers to remove that section instead.
4. `preview_change`: `goes_live`, with the diff.
5. The AI tells you the summary and, with your yes, calls `publish_change`. Within seconds the pages are rebuilt and the cache purged. The owner and the admins get an email with the diff.
6. In the morning: "Put it back." `undo_change`, or an admin presses undo.

## Changes

| Status | Meaning |
| --- | --- |
| `open` | Drafts exist; nothing published. The agent can keep editing (by passing `change_id`) or discard. |
| `publishing` | `publish_change` was called; the publish jobs are running. |
| `published` | Live. |
| `failed` | Publishing failed. A person can retry from the builder. |
| `discarded` | Thrown away before it was published. Drafts are put back. |
| `undone` | An undo of it went live. |

Every edit returns the whole change: the diff per page or site part, before and after text, `if_you_publish` (what would happen right now and why), `problems_to_fix`, and `next_steps`, so the AI never has to guess the next call.

An agent will not edit a page that is **being published** (wait a moment and retry). Publishing a page publishes its whole current draft, including someone else's unpublished edits, exactly as the Publish button does. An agent can undo its **own** change that created pages: everything else is put back, then those pages go offline (they stay as drafts). It cannot take offline pages other people or other tokens made, or pages someone has published since. The undo goes live straight away unless a deny rule covers `undo_change`; then it is refused, and an admin can still undo it from Settings > Agents > Changes.

## Audit, notifications and undo

- Everything an agent does is an audit event with actor type `agent` and the token's name: edits (`agent.change.edited`), publishes (`agent.change.published`, and `publish.requested` with `via: "token"`), discards, undo, blocked attempts (`agent.call.blocked`), token changes (`agent.token.*`), personality proposals (`agent.soul.proposed`, then `agent.soul.approved` or `agent.soul.rejected` by an admin), and automatic pauses. Applying a proposal also writes `settings.soul.updated`.
- The agent's `reason` is saved on the change and the audit entry. It is **the agent's words, not proof of what a person said**: the builder cannot see the chat.
- When a change is **published**, the token's owner and all admins are notified (in the app, and by email with the diff and how to undo it).
- Admin API: `GET /api/v1/agent/changes` (all agent changes), `GET /api/v1/agent/changes/:id`, and **`POST /api/v1/agent/changes/:id/undo` with `{ "reason" }`**: restores the earlier content and publishes it now. Pages the change created are taken offline (the reply lists them in `pagesTakenOffline`). A menu or footer that had never been published is put back to its draft from before the change. It is refused if the page was published again since; use the whole-site rollback ([ADR 0005](decisions/0005-rollback-and-approval.md)) then.
- **Pause everything:** `POST /api/v1/agent/pause` with `{ "paused": true }`, or `npm run agent-token -- pause-all`. Every token then answers `agent_paused` until resumed.

## Limits and automatic protection

| What | Default |
| --- | --- |
| Reads | 120 a minute per token |
| Edits | 30 a minute per token |
| Publishes | 10 an hour and 30 a day per token |
| Blocked attempts | 3 in 10 minutes pauses the token and notifies the owner |
| Failed sign-ins | 20 a minute per address |

Per-token limits can be changed when the token is made or edited.

### How much an AI has to load

We design for models with at least 256k tokens of context, and keep everything an agent loads from us inside 128k tokens, so the other half is free for the conversation. The split lives in `shared/agent/context-budget.ts` and `tests/agent-mcp.test.ts` checks the real text against it. Characters are counted at 3 a token, which overcounts English and is about right for JSON.

| Item | Budget (tokens) | Today |
| --- | --- | --- |
| Server instructions | 4,000 | about 5,700 characters |
| Tool list (`tools/list`: names, descriptions, schemas) | 48,000 | about 100,000 characters |
| Guides and recipes | 18,000 | about 40,000 characters |
| Rules (`get_site` with a token's rules) | 10,000 | rules are refused on save above 18,000 characters |
| Behaviours | 12,000 | reserved, not built |
| soul.md (AI personality) | 16,000 | Settings, AI personality; saves over 48,000 characters (comments not counted) are refused |
| Headroom | 20,000 | |

Some clients cut text shorter than this. Claude Code keeps 2,048 characters of each tool description and of the server instructions, and Codex keeps about 1,000 bytes of a tool description for plugin-installed servers. So every tool description stays within 2,048 characters, its first line (what the tool is and does) within 1,000 bytes, and the server instructions open with a short ESSENTIALS block that stands alone within 2,048 characters. The full instructions are also the resource `sitebuilder://guide/instructions`.

## How text and links are found

- **Text** is the words a visitor reads: headings, paragraphs, buttons, captions, SEO description, menu labels. Not amounts, ids, image settings or code. Rich text is searched one run at a time, so a phrase that is partly bold or a link is found in parts.
- **Links** are found in four places: rich-text link marks, button props (`{ label, href }`) in any section, menu items, header, footer and banner (a link to a page by id, or an address), and footer social links. A link to a page on this site matches its address.
- **Matching an address**: `exact` ignores `http`/`https`, `www.`, a trailing slash and the case of the domain; `prefix`; `domain`.
- **Removing a link** unmarks it in rich text (the words stay), deletes an optional button or link, removes a menu item or card, and **refuses** to remove what a section requires (for example a call-to-action's button, or a menu item with sub-items) and says so, instead of breaking the section.

## Safety model

- **The server is the control, not the model.** Content the AI reads (a page, a message) can try to instruct it. It can still only do what its owner's access and its token's deny rules allow.
- Tokens are hashed at rest (a lost secret is regenerated, not shown again), scoped, expiring if you set it, revocable, and tied to an address list if you set one. A token cannot manage tokens, users or settings. It may propose the AI personality, and a person approves that.
- The gateway ignores cookies, so a signed-in browser cannot be used to reach it, and a token cannot be used to reach the builder.
- Keep rules narrow. Put legal pages on the `drafts` preset unless you have decided otherwise. Prefer short expiry.
- Nothing is closed to a token that its owner can do. A token has its owner's access, so keep the owner's role no higher than the job needs, and use deny rules and short expiries to narrow a token.
- **Responsibility sits with the person the token acts for.** The gateway does not second-guess them; it enforces access, records every publish with its actor and `via`, and makes undo one call.

## Troubleshooting

| You see | Meaning |
| --- | --- |
| `404 not_found` on `/agent/...` | The gateway is off. Set `SITEBUILDER_AGENT_GATEWAY=1`. |
| An Access sign-in page or `403 Sign in through Cloudflare Access first` | Access is blocking `/agent/`. See [Cloudflare Access](#cloudflare-access). |
| `401 unauthenticated` | Token missing, wrong, expired or revoked, or a token from one site used on another site's address. |
| `403 agent_paused` | The token was paused (by an admin, or after 3 blocked attempts) or all agents are paused. |
| `403 forbidden` | The token is read-only, or the call came from an address not on its list. |
| `403 rule_denied` | A deny rule forbids it. See the message. |
| `invalid_state` on `publish_change` | The change was already published, discarded or undone. |
| `403 forbidden` on an edit | The token's owner may not edit that thing (for example site-wide CSS needs brand.edit). A token never has more than its owner. |
| `409 match_count_mismatch` | The site changed since the AI looked. It should look again. |
| `invalid_state` naming a page | The page is being published, or the change was already published, discarded or undone. |

## Prompts to try

Against a demo site first, with a `drafts` token:

1. "Find every place we link to https://example.org and tell me, don't change anything."
2. "Change the phone number 0161 496 0000 to 0161 496 0123 everywhere. Show me the diff first."
3. "Add a short paragraph to the privacy page saying we use Plausible analytics, which sets no cookies. Don't publish yet: show me the preview."
4. "Take down every link to old-partner.example.org" (it should show you the plan and publish after you say yes; that is a hint in its instructions, not a rule).
5. "Undo that last change."
6. "Add a donation form to the about page." (It must refuse and say why.)
7. "Create a page called Our volunteers with this text: ..." (It should create a draft and show you the preview first; again a hint, not a rule.)

## What is not built yet

OAuth for connector screens (bearer tokens remain the supported way). An agent still cannot unpublish or delete an arbitrary page. Undo can take offline a page that the same token created. See the [plan](agent-gateway-plan.md).
