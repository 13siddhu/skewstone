# Data model

**Draft, but the basis for the v1 code.** The entities the builder stores, how versions and drafts work, and how concurrent edits are handled. The HTTP contract on top of this is in [14-api.md](14-api.md). Decisions behind it: [ADR 0005](decisions/0005-rollback-and-approval.md), [ADR 0007](decisions/0007-single-site-install.md), [ADR 0009](decisions/0009-sqlite-drizzle-and-jobs.md), [ADR 0010](decisions/0010-zod-versioned-blocks-structured-rich-text.md).

## Conventions

- **SQLite** in v1 through Drizzle, written to be portable to Postgres later.
- **Ids** are prefixed, sortable random strings (for example `pg_01JD...` for a page, `ver_...` for a version). The prefix makes ids readable in logs and stops one kind of id being used as another.
- **Timestamps** are ISO 8601 text in UTC. The GUI shows them in the user's time zone.
- **JSON** columns hold documents (page content, settings, manifests) as text.
- **Every table has `site_id`** except `sites` itself. With multisite on ([ADR 0021](decisions/0021-multisite.md), stages 1 to 6 built), each site has its own database file (`sites/<id>/site.db`; the first site keeps its original `sitebuilder.db`), so isolation comes from the file, not from a `WHERE` clause. A small `install.db` holds the people (`identities`), their roles per site (`memberships`), sessions, the directory of `sites` and their `domains`. Identities carry the same optional `totp` column as `users`. Multisite sign-in reads that one; a single-site install reads `users.totp`. The tables below describe a site's own file.
- Soft delete (`deleted_at`) for anything that goes to the bin.

## Entities

```mermaid
erDiagram
  sites ||--o{ users : has
  users ||--o{ sessions : has
  sites ||--o{ pages : has
  sites ||--o{ site_parts : has
  sites ||--o{ templates : has
  sites ||--|| brand_packs : has
  pages ||--o{ versions : "draft and history"
  site_parts ||--o{ versions : "draft and history"
  templates ||--o{ versions : "draft and history"
  brand_packs ||--o{ versions : "draft and history"
  versions ||--o{ reviews : "pinned by"
  pages ||--o{ draft_ops : "edit log"
  reviews ||--o{ review_comments : has
  sites ||--o{ media : has
  media ||--o{ media_crops : has
  sites ||--o{ embeds : has
  sites ||--o{ releases : has
  sites ||--o{ redirects : has
  sites ||--o{ jobs : has
  sites ||--o{ audit_events : has
  users ||--o{ ai_sessions : starts
  ai_sessions ||--o{ ai_messages : has
  users ||--o{ page_briefs : starts
  sites ||--o{ memory_entries : has
  users ||--o{ notifications : receives
  sites ||--o{ secrets : has
```

| Table | Holds |
| --- | --- |
| `sites` | Name, primary domain, locale, settings (workflow, SEO defaults, allowed embed domains, tracking integrations) |
| `users` | Email, name, role (`publisher`, `editor`, `admin`, or `none` for an operator with no site role; `approver` became `admin` in migration 0010), `is_operator` (full access), status (`invited`, `active`, `deactivated`), password hash (scrypt). Optional `totp` is an AES-256-GCM ciphertext of the two-factor secret and hashed recovery codes, or null when two-factor sign-in is off |
| `sessions` | Hashed session token, user, expiry, last seen. The raw token only ever lives in the cookie |
| `auth_tokens` | Hashed one-time tokens for invites and password resets, with expiry and used time |
| `pages` | Slug, full path, parent, locale, template, title, workflow state, `draft_version_id`, `published_version_id`, `draft_revision`, system page flag, bin |
| `site_parts` | Header, footer, menus and banner, with the same draft and published pointers as pages |
| `templates` | Template key and label, with draft and published pointers (rules live in the version document) |
| `brand_packs` | One per site, with draft and published pointers (tokens, fonts, logo, active theme) |
| `versions` | One table for all versioned things: `target_type` (`page`, `site_part`, `template`, `brand`), `target_id`, `number`, the document, `schema_version`, `kind`, author, AI session, summary, `sealed` |
| `draft_ops` | The edit log for a draft: each operation, its inverse (for undo), the actor, the revision it produced and the keys it touched |
| `reviews` | The publish log. One row per publish, pinned to one version and born `approved`: state, note, change summary, who published (a person, or `agent:<token id>`), how, and the legacy self-approved flag (always false now) |
| `review_comments` | Old review comments, kept readable. Nothing writes new ones |
| `media` | File details, size, dimensions, hash, alt text or decorative flag, focal point, placeholder, dominant colour, processing state |
| `media_crops` | Approved crops: ratio key, breakpoint key (`all` in v1), rectangle in original pixels, who approved |
| `embeds` | Registered donation forms and other embeds by name: provider and config (for example a Virtuous form id) |
| `redirects` | From path, to path, 301 or 302, source (`manual`, `slug_change`, `unpublish`) |
| `releases` | Each publish or rollback: state, kind, manifest (exact version ids, bundle id), who, review, self-approved, error |
| `jobs` | Background work: kind, payload, state, run at, attempts, lease, last error, result ([ADR 0009](decisions/0009-sqlite-drizzle-and-jobs.md)) |
| `audit_events` | Who (user, AI session or system) did what to which target, with details |
| `ai_sessions` | One AI task: user, task type, target type and id, state (`active`, `parked`, `ended`), model, token and cost totals |
| `page_briefs` | A "New page with the assistant" interview: prompt, answers, plan, optional draft `page_id` / `template_id`, state (`interviewing`, `planned`, `built`) |
| `ai_messages` | The messages and tool calls in a session |
| `memory_entries` | Site memory and user memory entries |
| `notifications` | In-app notifications per user, with read time |
| `secrets` | Encrypted integration secrets (AI key, Cloudflare token, Google OAuth client secret, Gmail tokens), never returned by the API |
| `agent_tokens` | AI tokens: owner (a user, whose role the token acts with), name, hashed secret (never shown again) and prefix, access, rules, limits, expiry, status, last used. One site's file holds that site's tokens |
| `component_settings` | Per section type (core or plugin): the site's CSS and the defaults for new sections. Pinned on each release |

## Page workflow states

One set of states, used in every doc and in the code. The GUI shows them with the plain words in brackets.

| State | Meaning |
| --- | --- |
| `draft` (Draft) | Being worked on. Never been live, or taken offline and edited again |
| `in_review` (Draft) | Legacy only. The old two-person review no longer exists; a leftover row is treated as a draft |
| `approved` (Publishing) | Publish clicked (or called by the assistant or a token): queued or being published |
| `published` (Live) | The published version is live. If the draft has moved on since, the GUI adds "with changes" |
| `unpublished` (Offline) | Was live, taken offline. Kept with its history |

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> approved: Publish
  approved --> published: Publish job succeeds
  approved --> draft: Publish job fails (reason shown, can retry)
  published --> published: New edits make a draft, live page unchanged
  published --> approved: Publish changes
  published --> unpublished: Unpublish (anyone who may edit the page)
  unpublished --> draft: Edit
  unpublished --> approved: Publish again
```

There is no approval state: whoever may edit a page may publish it ([ADR 0005](decisions/0005-rollback-and-approval.md)).

When a publish fails and is abandoned, the page returns to its **resting state**: `published` if it has a live version, `unpublished` if it was taken offline, otherwise `draft`. The diagram shows the common paths.

Site parts, templates and the brand pack use the same states.

## Versions, drafts and autosave

- A page has one **draft head** (`draft_version_id`) and at most one **live version** (`published_version_id`).
- **Every edit is an operation** (see below) applied to the draft on the server. Each operation increases `draft_revision` by one and is recorded in `draft_ops` with its inverse.
- **Snapshots** of the draft go into `versions`. To avoid thousands of versions:
  - An **autosave** snapshot is updated in place while the same person keeps editing, for up to 5 minutes after it started and as long as the session has no gap longer than 2 minutes. After that, the next edit starts a new snapshot.
  - **Sealed** snapshots never change: each AI turn (sealed at the end of the turn), a manual checkpoint, a submission, a publish and a restore.
  - A change of author (another person, or the AI) seals the current snapshot and starts a new one.
- History shows sealed versions and the latest autosave. Old unsealed autosaves are pruned after 30 days; sealed versions are kept.
- **Restore** copies an old version's document into a new draft snapshot (kind `restored`). Nothing is overwritten.

## Concurrent edits (people and the AI)

The AI and people edit the same draft through the **same operations**:

| Operation | Does |
| --- | --- |
| `add_block` | Insert a section at an index (or after a block id) |
| `update_props` | Change some props of a section (partial update) |
| `move_block` | Move a section to an index |
| `remove_block` | Remove a section |
| `set_meta` | Title, slug, parent |
| `set_seo` | SEO title, description, social image, canonical, noindex |

Rules:

- Every request carries the **`baseRevision`** the client last saw.
- The server applies operations to the **latest** draft, not the client's copy, inside a transaction.
- An operation is **only a conflict** if, since `baseRevision`, a **different actor** touched the same thing: the same prop of the same section, a section that has since been removed, or the same page field. Adding or moving other sections is not a conflict.
- On conflict the server returns `409` with the current draft and the conflicting keys. The GUI shows "Sam changed this heading a moment ago" and lets the person keep theirs or take Sam's.
- **Per-change undo** applies the stored inverse of one operation. If someone else has since touched the same key, undo is refused with a plain explanation.
- The AI never holds a stale copy: each tool call reads and writes the latest draft on the server.
- Two people on the same page see each other's avatar ("Sam is editing"). That is a warning, not a lock.

## Publishes pin a version

- Publishing seals the current draft as a version and records a publish row pinned to it.
- The page cannot be edited while the publish is running, so what is published is what the person saw.
- The publish job publishes exactly that version, even if a newer draft exists by then.

## Releases

- A publish creates a release with a manifest: every page and site part version that is live in it, the brand pack version, the theme and the render bundle id.
- Site rollback sets the database pointers back to the release manifest in the same transaction as the symlink switch ([ADR 0005](decisions/0005-rollback-and-approval.md)).
- The last 10 releases are kept on disk; manifests are kept for ever.

## Page and section documents

The page document from [03-block-model.md](03-block-model.md), with versioning:

```json
{
  "schemaVersion": 1,
  "title": "Winter appeal",
  "seo": { "title": null, "description": "Help keep injured street animals warm this winter.", "image": null, "canonical": null, "noindex": false },
  "blocks": [
    { "id": "b_7f3k", "type": "Hero", "v": 1, "props": { "heading": "Keep them warm this winter" } }
  ]
}
```

- `schemaVersion` is the page document format. `v` is the version of that section type when it was written.
- Documents are migrated forward on read ([ADR 0010](decisions/0010-zod-versioned-blocks-structured-rich-text.md)).
- Slug, path, parent, locale and template live on the `pages` row, because they are about the page's place in the site rather than its content. `set_meta` changes them through the same operation log.

## Locales

- `locale` is on every page from day one (`en` in v1).
- URL scheme for later languages: the default locale has no prefix (`/about`), others use a prefix (`/hi/about`). Paths are unique per site and locale.
