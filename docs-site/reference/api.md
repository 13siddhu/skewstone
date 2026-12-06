---
title: API
---

# Agent API

Generated from `docs/agent-gateway-openapi.json`. This reference lists **102** operations. The count is produced by the generator.

| Method | Path | Summary |
| --- | --- | --- |
| `GET` | `/site` | Start here: the site, what this token may do (its owner's access), and some good-practice suggestions. |
| `GET` | `/pages` | List the pages of the site, with their address, type and state. |
| `GET` | `/page` | Read one page: every section with its id, text, rich text as markdown and links. |
| `GET` | `/site-part` | Read the header, footer, a menu, or the banner. |
| `GET` | `/components` | The section types a page can be built from, with guidance and the exact props of each. |
| `GET` | `/page-types` | The page types (templates) and which sections each allows or requires. |
| `GET` | `/search` | Find words anywhere on the site: every page, the header, footer, menus and banner. |
| `GET` | `/links` | Find every link to an address across the whole site, including buttons, menus and the footer. |
| `GET` | `/changes` | Your recent changes and their state. |
| `GET` | `/changes/{change_id}` | One change: its state and what it does. |
| `GET` | `/changes/{change_id}/preview` | Show exactly what an open change would do, and whether a rule would refuse it. Changes nothing. |
| `POST` | `/edits/text` | Replace words on one page, or everywhere on the site. |
| `POST` | `/edits/remove-link` | Take a link down: remove every link to an address on a page or the whole site. |
| `POST` | `/edits/replace-link` | Point every link to one address at a different address. |
| `POST` | `/edits/insert-rich-text` | Add paragraphs, headings or lists to a text section, written in simple markdown. |
| `POST` | `/edits/component` | Change props of one section, for example a heading, button or list of cards. |
| `POST` | `/edits/block-css` | Set or clear the custom CSS on one section. |
| `POST` | `/edits/add-component` | Add a section to a page. |
| `POST` | `/edits/remove-component` | Remove one section from a page. |
| `POST` | `/edits/move-component` | Move a section up or down a page. |
| `POST` | `/edits/page-details` | Change a page's title, address, or search-engine title and description. |
| `POST` | `/edits/create-page` | Create a new page as a draft. |
| `POST` | `/edits/create-pages` | Build several new pages (and menu entries) as one draft change. |
| `POST` | `/edits/menu/remove-item` | Remove an item from a menu. |
| `POST` | `/edits/menu/add-item` | Add an item to a menu. |
| `POST` | `/edits/menu/rename-item` | Change the words on a menu item. |
| `POST` | `/edits/menu/set-tile` | Set or clear a photo tile on a mega-menu sub-item. |
| `POST` | `/edits/banner` | Show, change or hide the site-wide banner. |
| `POST` | `/edits/header` | Change the header: its button (Donate, Give), the heart, the small link, see-through, style, colours (light or dark) and menu. |
| `POST` | `/edits/footer` | Change the footer words, contact, social links, tagline, layout, appearance (light or dark), menus or charity number. |
| `GET` | `/media` | List photos and videos in the media library, newest first. |
| `POST` | `/media/imports` | Import photos into the media library from public addresses, one or up to 25 per call (runs in the background). |
| `POST` | `/media/uploads` | Upload photo files (base64), up to 20 per call, with alt text and optional focal point. |
| `POST` | `/media/{media_id}/focal-point` | Set the point of a photo to keep in view when it is cropped to fit. |
| `GET` | `/media/imports/{import_id}` | See whether a photo import has finished, and get its media_id. |
| `POST` | `/media/{media_id}/alt` | Set the alt text of a photo in the library (or mark it decorative). |
| `POST` | `/changes/{change_id}/publish` | Make a change live NOW, as the person you act for. |
| `POST` | `/changes/{change_id}/discard` | Throw away an open change you do not want. Live pages are untouched. |
| `POST` | `/changes/{change_id}/undo` | Undo a change that went live: restore the earlier content as a new change. |
| `GET` | `/manage/settings` | Read the site settings: name, domain, tracking, SEO, AI and mail setup. |
| `POST` | `/manage/settings/update` | Change site settings: name, public domain, title pattern, tracking, SEO, AI, mail. |
| `POST` | `/manage/secrets` | Store an API key or secret (write-only). It can never be read back. |
| `POST` | `/soul` | Change the AI personality (tone of voice) the builder assistant uses. |
| `POST` | `/manage/agent-alerts` | Set where agent alerts (published, blocked, paused) are sent. |
| `POST` | `/manage/mail/test` | Send a test email through the site's mail setup. |
| `POST` | `/manage/ai/test` | Check that the AI provider settings work. |
| `POST` | `/manage/mail/google/start` | Start connecting Google Workspace for mail. Returns a sign-in link for a person to open. |
| `POST` | `/manage/mail/google/disconnect` | Disconnect the Google Workspace mail connection. |
| `POST` | `/manage/ai/xai/disconnect` | Disconnect the xAI sign-in used by the builder assistant. |
| `GET` | `/manage/users` | List the people who can sign in, with their role and status. |
| `POST` | `/manage/users/invite` | Invite a person and give them a role. They get an invite email, or with `active: true` are active at once. |
| `POST` | `/manage/users/update` | Change a user's role, operator flag or active status. |
| `GET` | `/manage/tokens` | List the agent tokens: name, access, rules, status. Never the secrets. |
| `POST` | `/manage/tokens/update` | Change another agent token: name, access, deny rules, limits, expiry, pause or resume. |
| `POST` | `/manage/tokens/create` | Make an agent token for a user (or your own owner). Returns the secret once. |
| `POST` | `/manage/tokens/rotate` | Give a token a new secret. The old secret stops at once. Returns the new one once. |
| `POST` | `/manage/tokens/revoke` | Revoke an agent token for good. Revoking your own ends this connection. |
| `POST` | `/manage/agents/pause` | Pause or resume every agent token at once (the kill switch). |
| `GET` | `/manage/brand` | Read the brand draft: colours, fonts, logo, theme and site-wide CSS. |
| `POST` | `/manage/brand/edit` | Change the brand draft: colours, fonts, logo, theme, site-wide CSS. |
| `POST` | `/manage/brand/publish` | Publish the brand draft, putting the new look live. |
| `GET` | `/manage/brand/versions` | List earlier saved versions of the brand. |
| `GET` | `/manage/page-types/get` | Read a page type's rules: which sections it allows, requires and orders. |
| `POST` | `/manage/page-types/create` | Create a new page type (template) as a draft. |
| `POST` | `/manage/page-types/update` | Change a page type's rules (draft). |
| `POST` | `/manage/page-types/publish` | Publish a page type draft. |
| `GET` | `/manage/plugins` | List installed plugins, their trust label, settings, site CSS and any waiting proposals. |
| `GET` | `/manage/plugins/repository` | List the plugins offered by the official plugin repository. |
| `POST` | `/manage/plugins/scaffold` | Start a new plugin: returns the files of a minimal, valid package. |
| `POST` | `/manage/plugins/validate` | Check plugin files without installing them. |
| `POST` | `/manage/plugins/install` | Install a declarative plugin from text files, as a self-installed plugin. |
| `POST` | `/manage/plugins/install-from-repository` | Install a plugin from the signed plugin repository. |
| `POST` | `/manage/plugins/enabled` | Turn a plugin on or off. |
| `POST` | `/manage/plugins/remove` | Uninstall a plugin. Its stored settings are kept until removed. |
| `POST` | `/manage/plugins/settings` | Save a plugin's settings. |
| `POST` | `/manage/plugins/css` | Save the site's own CSS for a plugin's blocks. |
| `POST` | `/manage/components/style` | Style a section type site-wide, or set its defaults for new sections. |
| `POST` | `/manage/plugins/remove-data` | Delete the leftover data of an uninstalled plugin. |
| `POST` | `/manage/plugins/decide` | Approve or reject a waiting plugin: an old proposal, or a plugin that asks for outside origins. |
| `GET` | `/manage/redirects` | List the site's redirects. |
| `POST` | `/manage/redirects/create` | Add a redirect from an old address to a new one. |
| `POST` | `/manage/redirects/delete` | Delete a redirect. |
| `GET` | `/manage/embeds` | List registered donation forms and embeds. |
| `POST` | `/manage/embeds/create` | Register a donation form or embed (Virtuous, YouTube, Tally, Google Forms). |
| `POST` | `/manage/pages/delete` | Move a page to the bin (taking it offline if it was live). |
| `GET` | `/manage/pages/deleted` | List pages in the bin. |
| `POST` | `/manage/pages/restore` | Bring a page back from the bin as a draft. |
| `POST` | `/manage/pages/unpublish` | Take a live page offline, optionally forwarding its address. |
| `GET` | `/manage/pages/versions` | List the saved versions of a page. |
| `POST` | `/manage/pages/restore-version` | Restore an older version of a page as the new draft. |
| `POST` | `/manage/media/delete` | Move a photo to the media bin. |
| `POST` | `/manage/site-parts/add` | Add a new menu or top banner (a draft until edited and published). |
| `GET` | `/manage/releases` | List recent site releases (what has been live). |
| `POST` | `/manage/releases/rollback` | Roll the whole live site back to an earlier release. |
| `GET` | `/manage/audit` | Read the audit log: who changed what, and whether a person, the assistant or a token did. |
| `GET` | `/manage/memory` | List the assistant's saved memory (site and the owner's own). |
| `POST` | `/manage/memory/add` | Save a short note in the assistant's memory. |
| `POST` | `/manage/memory/delete` | Delete a memory note. |
| `GET` | `/manage/system` | Operator only: server version, disk, database, last publish, last backup and job queue. |
| `GET` | `/manage/backups` | Backup settings, recent backup runs and the stored backup folders. |
| `POST` | `/manage/backups/create` | Start a backup now. |
| `GET` | `/manage/job` | Check a background job (a backup, a publish, an email). |

The same operations are the tools in [Tools](/reference/tools). Nothing here is copied by hand.
