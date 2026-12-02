# Agent gateway

Let an AI assistant read this site and change it, safely. It can fix a phone number, take a link down at 3am, or add a paragraph to the privacy policy, and the site owner decides how much of that happens without a person.

- Why and how it is built: [ADR 0018](decisions/0018-agent-gateway.md)
- Phases and what is built: [agent-gateway-plan.md](agent-gateway-plan.md)
- Every tool, input field and error, as the AI reads it: [agent-gateway-tools.md](agent-gateway-tools.md) (generated)
- REST description: [agent-gateway-openapi.json](agent-gateway-openapi.json) (generated; also served at `/agent/v1/openapi.json`)

## The short version

1. The AI connects with a **token** you make. The token signs in as **its owner**, a user of the builder. It can do exactly what that user's role can do in the builder, no more and no less (one permission check, `can()` in `shared/roles.ts`, for the builder screens and for the gateway).
2. Every edit it makes is saved as a **draft inside a change**. The live site does not move.
3. It asks for a **preview**: exactly what differs, what would go live, and any **warnings** (a money section, someone else's unpublished work on the same page).
4. It then **publishes**, with the same publish functions the builder's Publish button uses. A page goes live only at a **public address** the person has confirmed (`confirm_url`). If the owner's role cannot publish something, the call is refused (`forbidden`); nothing waits for another person.
5. Everything is in the **audit log**, and any change can be **undone in one call**.
6. Some things have no agent tool at all: users, tokens, secrets, backups and operator actions. Donation forms, embeds and the props that bind them are ordinary sections: a token edits them when its owner could in the builder (managing the embeds themselves is an approver job and has no agent tool). A draft token may propose a new AI personality or a plugin, and a person approves those.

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

Bypass switches off Cloudflare's Access logging for those requests. The protection for `/agent/` is then the token (and its owner's role), the rate limits and the audit log in the builder, so keep tokens narrow and expiring. If your client can send custom headers, a Cloudflare *Service Auth* policy with a service token is stronger than Bypass: it needs the extra headers `CF-Access-Client-Id` and `CF-Access-Client-Secret`, which most AI connector screens cannot send, so it is not the default.

## Make a token

A token has an **owner** (a user on this site; the token signs in as them), an **access level** (`read` or `draft`), optional **expiry** and **IP allow-list**, and **rate limits**. An admin makes tokens, for themselves or for another active user (`ownerUserId`). The secret starts `sbt_`, is shown once, and is stored only as a hash. The allow-list is checked against the last `X-Forwarded-For` entry. The shipped nginx overwrites that header with `$remote_addr` after Cloudflare real-ip (`deploy/cloudflare-real-ip.conf`) and clears `CF-Connecting-IP`. The app does not read `CF-Connecting-IP`. Anyone who runs without that nginx must overwrite `X-Forwarded-For` the same way. Appending, or trusting `CF-Connecting-IP` in the app, is not what this build does.

From the command line, on the server:

```bash
npm run agent-token -- create --name "Claude, emergencies" --days 90
npm run agent-token -- create --name "Claude, copy edits" --admin you@example.org
npm run agent-token -- create --name "Reader" --access read
npm run agent-token -- create --name "Office only" --ip 203.0.113.0/24
npm run agent-token -- list
npm run agent-token -- revoke agt_...
npm run agent-token -- pause-all     # the kill switch for every token
npm run agent-token -- resume-all
```

Or by the admin API (signed in as an admin, with the usual `Origin` header): `POST /api/v1/agent/tokens` with `{ "name", "access", "ownerUserId", "expiresAt", "ipAllow", "limits" }`. Tokens are also on the Settings screen, under Agents (`app/pages/settings/agents/`).

### What a token may do

There is no permission layer of its own (decided 2 Dec 2026). Sign-in identifies a user; after that the builder and the gateway ask the same question, `can(user, action)`, and call the same service functions:

| Owner's role | Through the gateway, as in the builder |
| --- | --- |
| publisher | Edit, publish, take offline, delete and restore pages, page CSS included (`page.*`). Not page types, menus, header, footer, banner or brand. |
| editor | As publisher, plus page types (`template.edit`). |
| approver | As editor, plus menus, header, footer and banner (`sitePart.edit`), brand and brand CSS (`brand.edit`), redirects, embeds. |
| admin | Everything above, plus the site settings `update_settings` takes (`settings.manage`). Site rollback stays an admin action in the builder. |

What the token adds is only operational, and it can only narrow access:

- **access**: `read` (look only) or `draft` (edit and publish as the owner).
- **rate limits**: reads and writes a minute, publishes an hour and a day (see [Limits](#limits-and-automatic-protection)).
- **IP allow-list**, **expiry**, **pause** (one token or all of them) and **revoke**.

`get_site` shows the agent who it acts for (`you.acting_for_user_id`, `you.role`), what it can and cannot update (`you.can_update`, `you.cannot_update`), whether it can publish pages (`you.can_publish_pages`), and its rate limits.

**A page is live only at a public address.** An empty address or an address that is only a GUID is not public, and neither is anything under the reserved `/_test/` prefix (nothing is served there; there is no public test address, and drafts are shown to a person through the builder preview, `draft_preview_url`), and publishing such a page is refused (`validation_failed`, `needs_public_url`). One function (`assertPublicUrl`) decides this for the builder and the gateway. The address must also be the one the person confirmed: `publish_change` and `undo_change` take `confirm_url` (one address or a list), and without it the answer is `confirmation_required`.

**Warnings, not blocks.** A money section (`ImpactTiers`, `DonationProgress`, `MatchBanner`, `MatchThermometer`) and someone else's unpublished work on the same page or part are shown in `if_you_publish.warnings` ("Check the amounts with the person before publishing."). They do not stop the publish. Failing page checks (a missing required section, missing alt text) still refuse it, as in the builder.

### What each part of a change is called

Each tool records what kind of change it made. These names appear in previews and the audit log; they do not grant or refuse anything.

| Action | Used by | Meaning |
| --- | --- | --- |
| `edit_text` | `edit_text`, `insert_rich_text` | Change words in existing text. |
| `remove_link` | `remove_link` | Take links out. The words stay, or the button or menu item goes. |
| `add_link` | `replace_link` | Add a link, or point one somewhere new. |
| `edit_sections` | `edit_component`, `add_component`, `remove_component`, `move_component` | Anything beyond plain text. |
| `edit_css` | `set_block_css` | Change custom CSS on a section. Needs `page.edit`, like any page change. |
| `edit_page_details` | `set_page_details` | Title, address, search settings. |
| `create_page` | `create_page`, `create_pages` | New pages. Each needs its address confirmed before it goes live. |
| `edit_menu` | `remove_menu_item`, `add_menu_item`, `rename_menu_item`, `set_menu_item_tile` | Menu items. Photo tiles only on a sub-item of the draft header's menu, and only while that header is mega. |
| `edit_banner` | `set_banner` | The site-wide banner. |
| `edit_footer` | `set_footer` | Footer words, contact details, social links, tagline, layout, links menu, legal menu, charity number. Not its colours or logo. |
| `edit_header` | `set_header` | The small header link, whether the header is see-through over the hero, and the heart on the existing Donate button. Not that button's words or target, and not colours or the logo. |
| `undo_change` | `undo_change` | Undo a change the token made. |

Outside changes: `unpublish_page` and `delete_page` take a page offline or put it in the bin (`page.unpublish`, `page.edit`; the same functions as the builder). `get_brand` and `set_brand` read and publish the brand, its menu style and brand CSS (`brand.edit`). `get_settings` and `update_settings` read and change site settings (`settings.manage`, admins). `list_media`, `import_media`, `get_media_import` and `set_alt_text` work for any token with draft access whose owner can upload media. A photo is only live once a published page uses it. Imports run in the background: `import_media` returns an `import_id`, and `get_media_import` says when it is done.

`set_block_css` drafts section CSS. `get_page` returns `custom_css` on every section, and `css` (the author's text, not the prefixed copy) when that text is not blank. Brand-wide CSS is `set_brand` with `customCss`. Page types have no CSS field. The builder assistant has no CSS tool.

Link, word and section counts come from comparing the draft with what is live.

## Connect a client

The MCP address is `https://<host>/agent/mcp` and the token goes in an `Authorization: Bearer sbt_...` header.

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

### What the AI is told

On connect the MCP server sends instructions, and offers:

- **Tools**: 50 of them, each with a long description (what, when, when not, before, effect, permission, returns, errors, example) and a full input schema with a description and example on every field.
- **Resources**: guides at `sitebuilder://guide/overview`, `tools`, `rules`, `content-model`, `markdown`, `errors`, and `sitebuilder://you` (who it acts for and what that role may do).
- `get_site.personality` and `sitebuilder://soul` are the tone of voice. `update_soul` proposes a new one. A person approves it on Settings, AI personality. It does not change what the token may do. An admin's token can change other site settings with `update_settings`.
- **Prompts and recipes**, with the same text as resources at `sitebuilder://recipe/<name>`: `take_a_link_down`, `update_policy_text`, `change_words`, `edit_a_section`, `create_a_page`, `publish_or_ask`, `undo_a_change`, `menu_and_banner`, `when_you_are_refused`.

All of it is reproduced in [agent-gateway-tools.md](agent-gateway-tools.md) so a person can read what the AI reads.

## AI personality

A draft token proposes a new personality with `update_soul` (`POST /agent/v1/soul`). Send the full text and a reason. The gateway stores a pending proposal and tells admins. The personality the assistant sees does not change.

No token can apply it, whoever owns it. Read tokens cannot propose. There is no tool that approves.

An admin approves or rejects on Settings, AI personality, or with `POST /api/v1/settings/soul/proposals/:id/approve` and `POST /api/v1/settings/soul/proposals/:id/reject`. Approval writes the personality the same way a direct save does. If the stored personality changed after the proposal, approval without `{ "overwrite": true }` is refused as stale.

`get_site.soul_proposal` (and `sitebuilder://you`) shows this token's pending proposal, or its newest one if none is pending. The fields are the id, status, stripped length, limit, whether it is stale, and when it was created. The proposed text is not included. One pending proposal per token: a new one from that token marks the earlier pending one superseded. Other tokens keep their own.

A proposal is audited as `agent.soul.proposed`. The decision is `agent.soul.approved` or `agent.soul.rejected`, with the admin as the actor. Applying it also writes `settings.soul.updated` with `source` `agent_proposal` and the proposal id.

## Plugins

Plugins follow the owner's role, like everything else (Spencer, 2 Dec 2026 08:48). A draft token sends a declarative plugin with `propose_plugin` (`POST /agent/v1/plugins`): text files only (json, html, css, svg), at most 32 files and 512 KiB, plus a reason. Installing plugin code is an approver action, so for a token whose owner is an approver or admin the package installs at once, as an upload on Settings, Plugins would (a plugin that loads external addresses still waits for an owner). For anyone else it is a pending proposal, which an approver installs or rejects on Settings, Plugins or with `decide_plugin_proposal` (`POST /agent/v1/plugins/decide`). Editor and up read plugins with `list_plugins` (`GET /agent/v1/plugins/list`) and change a plugin's settings and site CSS with `set_plugin_settings` and `set_plugin_css` (`POST /agent/v1/plugins/settings`, `/plugins/css`): the same services as the screen, live at once on every page that uses the plugin. Plugin blocks on pages are edited like core sections; a block that shows money carries the money warning. The manifest's `agent.writable` and `agentNever` are deprecated and ignored.

## The 3am takedown, as it looks

> *You, in Claude:* "The partnership with Old Partner ended tonight. Take every link to old-partner.example.org off the website."

1. `get_site`: the token acts for you, an admin, so it can publish pages, the menu and the footer.
2. `find_links` with `match: domain`: "7 links on 4 pages, plus the footer and the menu."
3. `remove_link` with `everywhere: true`, `expected_matches: 7`: one change with a diff for 4 pages, the footer and the menu. Words stay; buttons and menu items go. One link is the required button of a call-to-action, so it is listed under `could_not_remove` and the AI offers to remove that section instead.
4. `preview_change`: `goes_live_after_confirm`, with the four page addresses in `confirm_url`.
5. The AI tells you the summary and the addresses and, with your yes, calls `publish_change` with `confirm_url`. Within seconds the pages are rebuilt and the cache purged. You and the admins get an email with the diff.
6. In the morning: "Put it back." `undo_change` (with the same addresses confirmed) or an admin presses undo.

## Changes

| Status | Meaning |
| --- | --- |
| `open` | Drafts exist; nothing sent. The agent can keep editing (by passing `change_id`) or discard. |
| `publishing` | Published by the token's owner; the publish jobs are running. |
| `published` | Live. |
| `failed` | Publishing failed. A person can retry from the builder. |
| `discarded` | Thrown away before it was sent. Drafts are put back. |
| `undone` | An undo of it went live. |

Every edit returns the whole change: the diff per page or site part, before and after text, `if_you_publish` (what would happen right now and why), `problems_to_fix`, and `next_steps`, so the AI never has to guess the next call.

If someone else has **unpublished edits** on the same page, the preview warns that publishing will publish them too (as the builder's Publish button does). An agent can undo its **own** change that created pages: everything else is put back, then those pages go offline (they stay as drafts), when the owner may take pages offline (`page.unpublish`). It cannot undo over pages someone has published since. An admin can undo any agent change from Settings > Agents > Changes.

## Audit, notifications and undo

- Everything an agent does is an audit event with actor type `agent` and the token's name: edits (`agent.change.edited`), publishes, discards, undo, blocked attempts (`agent.call.blocked`), token changes (`agent.token.*`), personality proposals (`agent.soul.proposed`, then `agent.soul.approved` or `agent.soul.rejected` by an admin), and automatic pauses. Applying a proposal also writes `settings.soul.updated`.
- The agent's `reason` is saved on the change and the audit entry. It is **the agent's words, not proof of what a person said**: the builder cannot see the chat.
- When an agent **publishes** a change, the token's owner and all admins are notified (in the app, and by email with the diff and how to undo it).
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
| `get_site` / `sitebuilder://you` for one token | 10,000 | a few thousand characters; it no longer grows with the token |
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

- **The server is the control, not the model.** Content the AI reads (a page, a message) can try to instruct it. It can still only do what its owner's role allows, and a page goes live only at an address the person confirmed.
- Tokens are hashed at rest, scoped, expiring if you set it, revocable, and tied to an address list if you set one. A token cannot manage tokens, users, secrets or backups. An admin's token can change site settings as the admin can. It may propose the AI personality, and a person approves that.
- The gateway ignores cookies, so a signed-in browser cannot be used to reach it, and a token cannot be used to reach the builder.
- Give a token to the least powerful user who can do the job (a publisher token cannot touch the menu or brand). Prefer short expiry and an IP list.
- The public-address rule cannot be switched off by any setting. There is no agent-only list of forbidden sections (removed 2 Dec 2026).

## Troubleshooting

| You see | Meaning |
| --- | --- |
| `404 not_found` on `/agent/...` | The gateway is off. Set `SITEBUILDER_AGENT_GATEWAY=1`. |
| An Access sign-in page or `403 Sign in through Cloudflare Access first` | Access is blocking `/agent/`. See [Cloudflare Access](#cloudflare-access). |
| `401 unauthenticated` | Token missing, wrong, expired or revoked. |
| `403 agent_paused` | The token was paused (by an admin, or after 3 blocked attempts) or all agents are paused. |
| `403 forbidden` | The token is read-only, its owner's role cannot do this, or the call came from an address not on its list. |
| `403 forbidden` | The owner's role cannot do it, or there is no agent tool for it. See the message. |
| `428 confirmation_required` | The person has not confirmed the page address. Ask them, then send `confirm_url`. |
| `validation_failed` with `needs_public_url` | The page has no public address (empty, a GUID, or the reserved `/_test/` prefix, which is not served). Give it a real one with `set_page_details`. |
| `409 match_count_mismatch` | The site changed since the AI looked. It should look again. |
| `invalid_state` naming a page | The page is being published. |

## Prompts to try

Against a demo site first, with a token owned by a publisher:

1. "Find every place we link to https://example.org and tell me, don't change anything."
2. "Change the phone number 0161 496 0000 to 0161 496 0123 everywhere. Show me the diff first."
3. "Add a short paragraph to the privacy page saying we use Plausible analytics, which sets no cookies. Don't publish yet: show me first."
4. "Take down every link to old-partner.example.org" (it should publish after you confirm the addresses).
5. "Undo that last change."
6. "Add a donation form to the about page." (It adds a donation form section with an existing embed id if its owner can edit pages. It cannot create the embed itself.)
7. "Create a page called Our volunteers with this text: ..." (It must create a draft and ask you to confirm its address before publishing.)

## What is not built yet

OAuth for connector screens (bearer tokens remain the supported way). The builder has no Unpublish or Delete button on the page screen yet (the API routes exist; the agent has `unpublish_page` and `delete_page`). See the [plan](agent-gateway-plan.md).
