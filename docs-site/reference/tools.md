---
title: Tools
---

# Agent tools

Generated from `docs/agent-gateway-tools.md`. This reference lists **102** tools. The count is produced by the generator.

| Tool | Kind | REST | What it does |
| --- | --- | --- | --- |
| `get_site` | content | read | `GET /agent/v1/site` | Start here: the site, what this token may do (its owner's access), and some good-practice suggestions. |
| `list_pages` | content | read | `GET /agent/v1/pages` | List the pages of the site, with their address, type and state. |
| `get_page` | content | read | `GET /agent/v1/page` | Read one page: every section with its id, text, rich text as markdown and links. |
| `get_site_part` | content | read | `GET /agent/v1/site-part` | Read the header, footer, a menu, or the banner. |
| `list_components` | content | read | `GET /agent/v1/components` | The section types a page can be built from, with guidance and the exact props of each. |
| `list_page_types` | content | read | `GET /agent/v1/page-types` | The page types (templates) and which sections each allows or requires. |
| `search_content` | content | read | `GET /agent/v1/search` | Find words anywhere on the site: every page, the header, footer, menus and banner. |
| `find_links` | content | read | `GET /agent/v1/links` | Find every link to an address across the whole site, including buttons, menus and the footer. |
| `list_changes` | content | read | `GET /agent/v1/changes` | Your recent changes and their state. |
| `get_change` | content | read | `GET /agent/v1/changes/{change_id}` | One change: its state and what it does. |
| `preview_change` | content | read | `GET /agent/v1/changes/{change_id}/preview` | Show exactly what an open change would do, and whether a rule would refuse it. Changes nothing. |
| `edit_text` | content | draft | `POST /agent/v1/edits/text` | Replace words on one page, or everywhere on the site. |
| `remove_link` | content | draft | `POST /agent/v1/edits/remove-link` | Take a link down: remove every link to an address on a page or the whole site. |
| `replace_link` | content | draft | `POST /agent/v1/edits/replace-link` | Point every link to one address at a different address. |
| `insert_rich_text` | content | draft | `POST /agent/v1/edits/insert-rich-text` | Add paragraphs, headings or lists to a text section, written in simple markdown. |
| `edit_component` | content | draft | `POST /agent/v1/edits/component` | Change props of one section, for example a heading, button or list of cards. |
| `set_block_css` | content | draft | `POST /agent/v1/edits/block-css` | Set or clear the custom CSS on one section. |
| `add_component` | content | draft | `POST /agent/v1/edits/add-component` | Add a section to a page. |
| `remove_component` | content | draft | `POST /agent/v1/edits/remove-component` | Remove one section from a page. |
| `move_component` | content | draft | `POST /agent/v1/edits/move-component` | Move a section up or down a page. |
| `set_page_details` | content | draft | `POST /agent/v1/edits/page-details` | Change a page's title, address, or search-engine title and description. |
| `create_page` | content | draft | `POST /agent/v1/edits/create-page` | Create a new page as a draft. |
| `create_pages` | content | draft | `POST /agent/v1/edits/create-pages` | Build several new pages (and menu entries) as one draft change. |
| `remove_menu_item` | content | draft | `POST /agent/v1/edits/menu/remove-item` | Remove an item from a menu. |
| `add_menu_item` | content | draft | `POST /agent/v1/edits/menu/add-item` | Add an item to a menu. |
| `rename_menu_item` | content | draft | `POST /agent/v1/edits/menu/rename-item` | Change the words on a menu item. |
| `set_menu_item_tile` | content | draft | `POST /agent/v1/edits/menu/set-tile` | Set or clear a photo tile on a mega-menu sub-item. |
| `set_banner` | content | draft | `POST /agent/v1/edits/banner` | Show, change or hide the site-wide banner. |
| `set_header` | content | draft | `POST /agent/v1/edits/header` | Change the header: its button (Donate, Give), the heart, the small link, see-through, style, colours (light or dark) and menu. |
| `set_footer` | content | draft | `POST /agent/v1/edits/footer` | Change the footer words, contact, social links, tagline, layout, appearance (light or dark), menus or charity number. |
| `list_media` | content | read | `GET /agent/v1/media` | List photos and videos in the media library, newest first. |
| `import_media` | content | draft | `POST /agent/v1/media/imports` | Import photos into the media library from public addresses, one or up to 25 per call (runs in the background). |
| `upload_media` | content | draft | `POST /agent/v1/media/uploads` | Upload photo files (base64), up to 20 per call, with alt text and optional focal point. |
| `set_media_focal_point` | content | draft | `POST /agent/v1/media/{media_id}/focal-point` | Set the point of a photo to keep in view when it is cropped to fit. |
| `get_media_import` | content | read | `GET /agent/v1/media/imports/{import_id}` | See whether a photo import has finished, and get its media_id. |
| `set_alt_text` | content | draft | `POST /agent/v1/media/{media_id}/alt` | Set the alt text of a photo in the library (or mark it decorative). |
| `publish_change` | content | decide | `POST /agent/v1/changes/{change_id}/publish` | Make a change live NOW, as the person you act for. |
| `discard_change` | content | decide | `POST /agent/v1/changes/{change_id}/discard` | Throw away an open change you do not want. Live pages are untouched. |
| `undo_change` | content | decide | `POST /agent/v1/changes/{change_id}/undo` | Undo a change that went live: restore the earlier content as a new change. |
| `get_settings` | site_admin | read | `GET /agent/v1/manage/settings` | Read the site settings: name, domain, tracking, SEO, AI and mail setup. |
| `update_settings` | site_admin | manage | `POST /agent/v1/manage/settings/update` | Change site settings: name, public domain, title pattern, tracking, SEO, AI, mail. |
| `write_secret` | site_admin | manage | `POST /agent/v1/manage/secrets` | Store an API key or secret (write-only). It can never be read back. |
| `update_soul` | site_admin | manage | `POST /agent/v1/soul` | Change the AI personality (tone of voice) the builder assistant uses. |
| `set_agent_alerts` | site_admin | manage | `POST /agent/v1/manage/agent-alerts` | Set where agent alerts (published, blocked, paused) are sent. |
| `send_test_email` | site_admin | manage | `POST /agent/v1/manage/mail/test` | Send a test email through the site's mail setup. |
| `test_ai_connection` | site_admin | manage | `POST /agent/v1/manage/ai/test` | Check that the AI provider settings work. |
| `start_google_mail_connect` | site_admin | manage | `POST /agent/v1/manage/mail/google/start` | Start connecting Google Workspace for mail. Returns a sign-in link for a person to open. |
| `disconnect_google_mail` | site_admin | manage | `POST /agent/v1/manage/mail/google/disconnect` | Disconnect the Google Workspace mail connection. |
| `disconnect_xai_login` | site_admin | manage | `POST /agent/v1/manage/ai/xai/disconnect` | Disconnect the xAI sign-in used by the builder assistant. |
| `list_users` | site_admin | read | `GET /agent/v1/manage/users` | List the people who can sign in, with their role and status. |
| `invite_user` | site_admin | manage | `POST /agent/v1/manage/users/invite` | Invite a person and give them a role. They get an invite email, or with `active: true` are active at once. |
| `update_user` | site_admin | manage | `POST /agent/v1/manage/users/update` | Change a user's role, operator flag or active status. |
| `list_tokens` | site_admin | read | `GET /agent/v1/manage/tokens` | List the agent tokens: name, access, rules, status. Never the secrets. |
| `update_token` | site_admin | manage | `POST /agent/v1/manage/tokens/update` | Change another agent token: name, access, deny rules, limits, expiry, pause or resume. |
| `create_token` | site_admin | manage | `POST /agent/v1/manage/tokens/create` | Make an agent token for a user (or your own owner). Returns the secret once. |
| `rotate_token` | site_admin | manage | `POST /agent/v1/manage/tokens/rotate` | Give a token a new secret. The old secret stops at once. Returns the new one once. |
| `revoke_token` | site_admin | manage | `POST /agent/v1/manage/tokens/revoke` | Revoke an agent token for good. Revoking your own ends this connection. |
| `set_agents_paused` | site_admin | manage | `POST /agent/v1/manage/agents/pause` | Pause or resume every agent token at once (the kill switch). |
| `get_brand` | design | read | `GET /agent/v1/manage/brand` | Read the brand draft: colours, fonts, logo, theme and site-wide CSS. |
| `edit_brand` | design | manage | `POST /agent/v1/manage/brand/edit` | Change the brand draft: colours, fonts, logo, theme, site-wide CSS. |
| `publish_brand` | design | manage | `POST /agent/v1/manage/brand/publish` | Publish the brand draft, putting the new look live. |
| `list_brand_versions` | design | read | `GET /agent/v1/manage/brand/versions` | List earlier saved versions of the brand. |
| `get_page_type` | design | read | `GET /agent/v1/manage/page-types/get` | Read a page type's rules: which sections it allows, requires and orders. |
| `define_page_type` | design | manage | `POST /agent/v1/manage/page-types/create` | Create a new page type (template) as a draft. |
| `update_page_type` | design | manage | `POST /agent/v1/manage/page-types/update` | Change a page type's rules (draft). |
| `make_page_type_live` | design | manage | `POST /agent/v1/manage/page-types/publish` | Publish a page type draft. |
| `list_plugins` | plugins | read | `GET /agent/v1/manage/plugins` | List installed plugins, their trust label, settings, site CSS and any waiting proposals. |
| `list_plugin_repository` | plugins | read | `GET /agent/v1/manage/plugins/repository` | List the plugins offered by the official plugin repository. |
| `scaffold_plugin` | plugins | read | `POST /agent/v1/manage/plugins/scaffold` | Start a new plugin: returns the files of a minimal, valid package. |
| `validate_plugin` | plugins | read | `POST /agent/v1/manage/plugins/validate` | Check plugin files without installing them. |
| `install_plugin` | plugins | manage | `POST /agent/v1/manage/plugins/install` | Install a declarative plugin from text files, as a self-installed plugin. |
| `install_plugin_from_repository` | plugins | manage | `POST /agent/v1/manage/plugins/install-from-repository` | Install a plugin from the signed plugin repository. |
| `set_plugin_enabled` | plugins | manage | `POST /agent/v1/manage/plugins/enabled` | Turn a plugin on or off. |
| `remove_plugin` | plugins | manage | `POST /agent/v1/manage/plugins/remove` | Uninstall a plugin. Its stored settings are kept until removed. |
| `save_plugin_settings` | plugins | manage | `POST /agent/v1/manage/plugins/settings` | Save a plugin's settings. |
| `set_plugin_css` | plugins | manage | `POST /agent/v1/manage/plugins/css` | Save the site's own CSS for a plugin's blocks. |
| `set_component_style` | design | manage | `POST /agent/v1/manage/components/style` | Style a section type site-wide, or set its defaults for new sections. |
| `remove_plugin_data` | plugins | manage | `POST /agent/v1/manage/plugins/remove-data` | Delete the leftover data of an uninstalled plugin. |
| `decide_plugin` | plugins | manage | `POST /agent/v1/manage/plugins/decide` | Approve or reject a waiting plugin: an old proposal, or a plugin that asks for outside origins. |
| `list_redirects` | site_ops | read | `GET /agent/v1/manage/redirects` | List the site's redirects. |
| `create_redirect` | site_ops | manage | `POST /agent/v1/manage/redirects/create` | Add a redirect from an old address to a new one. |
| `delete_redirect` | site_ops | manage | `POST /agent/v1/manage/redirects/delete` | Delete a redirect. |
| `list_embeds` | site_ops | read | `GET /agent/v1/manage/embeds` | List registered donation forms and embeds. |
| `create_embed` | site_ops | manage | `POST /agent/v1/manage/embeds/create` | Register a donation form or embed (Virtuous, YouTube, Tally, Google Forms). |
| `delete_page` | site_ops | manage | `POST /agent/v1/manage/pages/delete` | Move a page to the bin (taking it offline if it was live). |
| `list_deleted_pages` | site_ops | read | `GET /agent/v1/manage/pages/deleted` | List pages in the bin. |
| `restore_deleted_page` | site_ops | manage | `POST /agent/v1/manage/pages/restore` | Bring a page back from the bin as a draft. |
| `unpublish_page` | site_ops | manage | `POST /agent/v1/manage/pages/unpublish` | Take a live page offline, optionally forwarding its address. |
| `list_page_versions` | site_ops | read | `GET /agent/v1/manage/pages/versions` | List the saved versions of a page. |
| `restore_page_version` | site_ops | manage | `POST /agent/v1/manage/pages/restore-version` | Restore an older version of a page as the new draft. |
| `delete_media` | site_ops | manage | `POST /agent/v1/manage/media/delete` | Move a photo to the media bin. |
| `add_site_part` | site_ops | manage | `POST /agent/v1/manage/site-parts/add` | Add a new menu or top banner (a draft until edited and published). |
| `list_releases` | site_ops | read | `GET /agent/v1/manage/releases` | List recent site releases (what has been live). |
| `rollback_site` | site_ops | manage | `POST /agent/v1/manage/releases/rollback` | Roll the whole live site back to an earlier release. |
| `read_audit_log` | site_admin | read | `GET /agent/v1/manage/audit` | Read the audit log: who changed what, and whether a person, the assistant or a token did. |
| `list_memory` | site_admin | read | `GET /agent/v1/manage/memory` | List the assistant's saved memory (site and the owner's own). |
| `add_memory` | site_admin | manage | `POST /agent/v1/manage/memory/add` | Save a short note in the assistant's memory. |
| `delete_memory` | site_admin | manage | `POST /agent/v1/manage/memory/delete` | Delete a memory note. |
| `get_system_status` | site_admin | read | `GET /agent/v1/manage/system` | Operator only: server version, disk, database, last publish, last backup and job queue. |
| `list_backups` | site_admin | read | `GET /agent/v1/manage/backups` | Backup settings, recent backup runs and the stored backup folders. |
| `create_backup` | site_admin | manage | `POST /agent/v1/manage/backups/create` | Start a backup now. |
| `get_job` | site_admin | read | `GET /agent/v1/manage/job` | Check a background job (a backup, a publish, an email). |

Field-by-field descriptions stay in the repository source. This page is regenerated by `npm --prefix docs-site run build`.
