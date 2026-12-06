# API contract

**Draft, but the basis for the v1 code.** The builder's HTTP API, served by Nitro. The GUI and the AI harness use the same operations and the same validation, so this API is also the contract the AI tools are built on ([12-ai-harness.md](12-ai-harness.md#tools)). Entities are in [13-data-model.md](13-data-model.md).

## Conventions

- Base path **`/api/v1`**. JSON in and out, UTF-8. On a multisite install ([16-operations.md](16-operations.md#multisite)) every route except sign-in, sign-out, invite, password and the site list is also under **`/api/v1/s/<slug>/`** for another site (for example `/api/v1/s/harbour/pages`); `/api/v1` alone is the first site. A site the person is not a member of answers 404.
- **Auth:** a session cookie (`sb_session`, `HttpOnly`, `Secure`, `SameSite=Strict`). No tokens in local storage.
- **CSRF:** cookies are `SameSite=Strict`, and every request that changes something must have an `Origin` header matching the builder's own origin.
- **Validation:** every body and query is checked with Zod before any work is done.
- **Permissions:** checked on the server on every route, by role, and for AI calls also by task and target. The GUI hiding a button is never the protection. **Access is the only rule** ([ADR 0005](decisions/0005-rollback-and-approval.md)): there is no separate publish permission, so whoever may edit a thing may publish it, and a human, the assistant and an agent token are all checked by the same core with the user's own rights. Custom CSS on a section follows `page.edit` (whoever can edit the section can write its CSS). Site-wide CSS is a field of the brand and follows `brand.edit` (Editor and up).
- **Lists** take `page` and `pageSize` (default 25, maximum 100) and return `{ items, page, pageSize, total }`.
- **Times** are ISO 8601 UTC.
- **Ids** are prefixed strings ([13-data-model.md](13-data-model.md#conventions)).

## Errors

One shape for every error, written so the GUI can show `message` to a person as is, and the AI can read `fields` and fix its call.

```json
{
  "error": {
    "code": "validation_failed",
    "message": "The heading is too long. Keep it under 80 characters.",
    "fields": [{ "path": "ops.0.props.heading", "message": "Must be 80 characters or fewer." }]
  }
}
```

| Status | `code` | When |
| --- | --- | --- |
| 400 | `validation_failed` | Body or query failed validation, or a section failed its schema or template rules |
| 401 | `unauthenticated` | No valid session |
| 403 | `forbidden` | Role, task or target does not allow it |
| 403 | `csrf` | Missing or wrong `Origin` |
| 404 | `not_found` | No such thing on this site |
| 409 | `conflict` | Someone else changed the same thing since `baseRevision` (body includes `current` and `conflicts`) |
| 409 | `invalid_state` | For example publishing while a publish is already in flight |
| 429 | `rate_limited` | Too many attempts (sign-in, the two-factor code, AI messages) |
| 500 | `internal` | Something broke. A reference id is included and logged |

## Endpoints (v1)

### Auth and users

| Method and path | Who | Does |
| --- | --- | --- |
| `POST /auth/login` | Anyone | Email and password. Sets the session cookie, or returns `{ twoFactorRequired: true, challenge }` when that person has two-factor on (no cookie yet). The public demo never asks for a code. Rate limited |
| `POST /auth/login/totp` | Challenge from login | `{ challenge, code }`: a 6-digit code or a recovery code. Sets the session cookie. Rate limited separately from the password |
| `GET /auth/totp` | Signed in | `{ enabled }` |
| `POST /auth/totp/start` | Signed in | Begins enrolment. Returns the base32 secret and the `otpauth://` URI. Not on the public demo |
| `POST /auth/totp/confirm` | Signed in | `{ code }`. Turns two-factor on and returns 8 recovery codes, once |
| `POST /auth/totp/disable` | Signed in | `{ password }` or `{ code }`. Turns two-factor off |
| `POST /auth/logout` | Signed in | Ends the session |
| `GET /auth/me` | Signed in | Current user, role, operator flag |
| `POST /auth/invite/accept` | Invite token | Set name and password |
| `POST /auth/password/reset-request` | Anyone | Always answers the same way, emails a link if the account exists |
| `POST /auth/password/reset` | Reset token | New password, ends other sessions |
| `GET /users` | Admin | List users. Each item includes `totpEnabled`. The ciphertext is never returned |
| `POST /users/:id/totp/reset` | Admin | Turn off another person's two-factor sign-in. Resetting yourself is `409 invalid_state` (turn it off from your own account) |
| `POST /users` | Admin | Invite a user with a role. On the first site this sends an email. On any other site, a brand-new person gets `inviteUrl` (a one-time `/invite#token=…` link, valid 7 days, shown once); someone who already has an account is added and can sign in. `isOperator: true`, or the role `none` (an operator with no site role), needs an operator and is only accepted on the first site: anyone else gets 403 |
| `PATCH /users/:id` | Admin | Change role or status. Setting or clearing `isOperator`, or setting the role `none`, needs an operator: anyone else gets 403, including on their own account |
| `GET /users/:id/tokens` | Admin, or the person | A person's AI tokens that are not revoked (metadata only, never a secret) |
| `POST /users/:id/tokens` | Admin, or the person for themselves | Issue an AI token that acts as that person. Body `{ name?, access?: "read" \| "draft" }`. The secret is in the reply once. A deactivated person gets none |
| `POST /agent/tokens/:id/regenerate` | Admin, or the token's person | New secret for the same token; the old one stops at once. The secret is in the reply once |
| `DELETE /agent/tokens/:id` | Admin, or the token's person | Revoke a token |
| `GET /sites` | Signed in | The sites the person can switch to (all of them for a platform operator); empty without multisite |
| `POST /sites` | Platform operator | Create a site: `{ name, slug? }`. The creator becomes its first admin. This is also the Settings, Sites screen. Answers `not_set_up` unless multisite is on |

### Pages

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /pages` | Editor+ | List with `search`, `state`, `template`, `parentId` |
| `POST /pages` | Editor+ | Create a page: `{ title, template, parentId?, slug? }`. Returns the page with an empty draft built from the template's starting sections |
| `GET /pages/:id` | Editor+ | Page row, current draft document, `draftRevision`, live version id, current review |
| `POST /pages/:id/ops` | Editor+ | Apply operations: `{ baseRevision, ops: [...] }`. Returns `{ revision, doc, opIds }`, or `409 conflict` |
| `GET /pages/:id/ops` | Editor+ | Operation log since a revision: `?since=` (for catching up after a conflict) |
| `POST /pages/:id/undo` | Editor+ | Undo one operation: `{ opId }` |
| `POST /pages/:id/checkpoint` | Editor+ | Seal the current draft as a named version: `{ summary }` |
| `GET /pages/:id/versions` | Editor+ | Version history (sealed versions and the latest autosave) |
| `GET /pages/:id/versions/:versionId` | Editor+ | One version's document (migrated forward) |
| `POST /pages/:id/versions/:versionId/restore` | Editor+ | Copy an old version into a new draft snapshot |
| `POST /pages/:id/publish` (and `/submit`, kept as an alias) | Editor+ (whoever may edit the page) | Publish the current draft: `{ note? }`. Seals a version, records the publish with `via`, queues a job. Runs blocking checks first |
| `POST /pages/:id/unpublish` | Editor+ (same right as editing) | Take offline: `{ redirectTo? }`. Queues a publish |
| `DELETE /pages/:id` | Publisher+ | Move to the bin. Live pages must be unpublished first |
| `GET /pages/bin` | Publisher+ | Pages in the bin |
| `POST /pages/:id/restore` | Publisher+ | Bring back from the bin as a draft. If its address is taken (or its parent is gone) it comes back at the top level with `-restored` on the slug, and `moved: true` |

### Reviews

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /reviews` | Editor+ | Publish history (who published what) |
| `GET /reviews/:id` | Editor+ | One publish record, pinned version, diff against what was live |
| `POST /reviews/:id/approve` and `.../send-back` | — | Removed. Returns `invalid_state`. Click Publish instead ([ADR 0005](decisions/0005-rollback-and-approval.md)) |
| `POST /reviews/:id/comments` | Editor+ | `{ body, blockId? }` (kept for notes on a publish record) |

### Site parts, templates, brand

Same pattern as pages: `GET /site-parts`, `GET /site-parts/:id`, `GET /site-parts/:id/versions`, `POST /site-parts/:id/ops`, `POST /site-parts/:id/publish` (and `/submit`, an alias; the right to edit a site part is the right to publish it: approvers and admins). Site parts are small, so their one operation is `{ op: 'replace', doc }` with the whole document, checked against the schema for its kind (`shared/site-parts.ts`). Menu links point at page ids, so they follow page moves; a link to a page that no longer exists blocks the edit, and a link to a page that is not live yet is a warning. A page a menu links to can't be binned until the link is removed. Templates and the brand pack follow the same shape under `/templates` and `/brand` (admins only). `GET /brand`, `POST /brand/ops` (`{ op: 'replace', doc }`), `POST /brand/publish` (and `/submit`) and `GET /brand/versions` edit the one brand pack for the site: colours, fonts, logo, active theme, and the menu look (`simple`, `centred`, `mega`, `hamburger`). The menu look changes how the header presents the same menu tree, and the static renderer reads it from the published brand pack (falling back to the header's own style).

`GET /components` (Editor+) lists every section type, core or plugin, with the site's CSS and defaults for it. `PUT /components` (Editor+, `{ type, css?, defaults? }`; the type goes in the body because plugin types contain a slash) saves one type's CSS and/or defaults: CSS is checked like custom CSS and re-renders the live site, defaults only affect sections added later. This is what the **Sections** screen uses ([04-gui.md](04-gui.md#sections), [11-theming.md](11-theming.md#section-types)).

### Media and embeds

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /media` | Editor+ | List and search, optional `kind=image` or `video`. Each item includes a `preview` filename |
| `POST /media` | Editor+ | Upload (multipart). Returns the media item in `processing` state and a job id |
| `GET /media/:id` | Editor+ | Details, renditions, crops, where it is used |
| `GET /media/:id/files/:name` | Editor+ | One rendition, for previews in the builder |
| `PATCH /media/:id` | Editor+ | Alt text, decorative flag, focal point |
| `POST /media/:id/crops` | Editor+ | Approve a crop: `{ ratio, rect }` |
| `DELETE /media/:id` | Editor+ | Bin. Refused while in use on a live page |
| `GET /embeds` | Publisher+ | Registered forms and embeds, plus `allowedProviders`, `embedHosts` and `embedAnyHost` |
| `POST /embeds` | Editor+ | Register one. When `allowedEmbedProviders` is set, the provider must be on it. A generic iframe host must be in `choices.embedHosts` unless `choices.embedAnyHost` is on |
| `DELETE /embeds/:id` | Editor+ | Archive. Already published pages keep it until the next publish |

### Publishing, redirects, jobs

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /releases` | Admin | Publish log |
| `POST /releases/:id/rollback` | Admin | Emergency site rollback: `{ reason }` (required). Always logged and emailed |
| `GET /redirects`, `POST /redirects`, `DELETE /redirects/:id` | Admin | Manage redirects |
| `GET /jobs/:id` | Signed in (own jobs), Operator | Progress and result of a background job |

### Preview links

Read-only draft links for people without a sign-in ([ADR 0022](decisions/0022-preview-links.md), [security](15-security.md#preview-links)). People only: an agent token or the assistant gets `forbidden`.

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /preview-links/status` | Signed in | `{ enabled, serverOff, configured }` |
| `GET /preview-links?subjectType=page\|change&subjectId=` | Page: publisher and up. Change: admin | The links made for that page or change, with state, views and who made them. Never the link itself |
| `POST /preview-links` | Page: publisher and up. Change: admin | `{ subjectType, subjectId, days?: 1-30 (7), label? }`. Returns `{ link, url }`; `url` is shown only here. Needs the feature on and `SITEBUILDER_PREVIEW_ORIGIN` |
| `DELETE /preview-links/:id` | The maker, or an admin | End one link now |
| `POST /preview-links/revoke-all` | Admin | End every link: `{ revoked }` |

The links themselves (`GET /s/<link>`, `/s/<link>/m/…`, `/a/…`, `/f/…`) are served only on the preview host, not under `/api`.

### AI

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /ai/status` | Signed in | Whether the assistant is on and available, why not if it isn't, and the current caps |
| `POST /ai/page-briefs` | Editors and up, when the assistant is available | Start a new-page interview: `{ prompt }`. Returns a question or a plan. Does not create a page |
| `GET /ai/page-briefs/:id` | Brief owner | Current interview, plan or built page id |
| `POST /ai/page-briefs/:id/answers` | Brief owner | `{ questionId, chip, text }`. Next question or a plan |
| `POST /ai/page-briefs/:id/build` | Brief owner | `{ saveAsTemplate? }`. Creates a **draft** page (never published) and optionally a draft page type. Returns `pageId` |
| `POST /ai/sessions` | By task type and role | Start a task: `{ taskType, targetId }`. Reuses the caller's active session for the same task and target |
| `GET /ai/sessions/:id` | Session owner | Session and messages |
| `POST /ai/sessions/:id/messages` | Session owner | Send `{ text }`. Streams progress events (server-sent events): text, tool started, tool result, needs you, finished, error |
| `POST /ai/sessions/:id/cancel` | Session owner | Stop the current turn at the next step. `{ endSession: false }` leaves the session open; the default ends it |
| `GET /memory`, `POST /memory`, `DELETE /memory/:id` | Site memory: admins edit, all read. User memory: own | Memory entries |
| `POST /memory/:id/accept` | Owner (user memory), Admin (site memory) | Save an entry the assistant proposed |

Tools run inside the server. They call the same services as the routes above, so they get the same validation, and on top of that every call is checked by the task scope check (task type, role, bound target) described in [12-ai-harness.md](12-ai-harness.md#task-scoped-tools).

### Settings, audit, system

| Method and path | Who | Does |
| --- | --- | --- |
| `GET /settings`, `PATCH /settings` | Admin | Site settings, including `previewLinks.enabled`, mail and the assistant (provider, model, monthly/session/request caps in pence) |
| `POST /settings/ai/test` | Admin | One-shot connection test. Does not start a session or count against caps. Never returns the key |
| `GET /settings/ai/models` | Admin | xAI chat models for the picker. Uses the site's xAI key or sign-in when one is set, otherwise a short curated list. Never returns the key |
| `GET /settings/soul`, `PUT /settings/soul` | Admin | The assistant's personality. A stored null means the shipped default. PUT checks the 48,000 character limit after comments are removed. The raw text can be up to 200,000 characters |
| `GET /settings/soul/proposals` | Admin | Pending personality proposals from before 2 Dec 2026 (nothing creates new ones; with the raw text) and the 20 newest decided ones (without the text) |
| `POST /settings/soul/proposals/:id/approve` | Admin | Apply a pending proposal. Body `{ overwrite?: boolean }`. Stale without overwrite is 409 with `stale: true` |
| `POST /settings/soul/proposals/:id/reject` | Admin | Reject a pending proposal. Body `{ note? }`, trimmed, at most 500 characters. An empty note is stored as null |
| `PUT /settings/secrets/:name` | Admin or Operator | Write-only: AI key, Cloudflare token, Google OAuth client secret. Never readable afterwards. Gmail tokens cannot be set this way |
| `POST /settings/mail/google/start` | Admin | Returns the Google OAuth URL to connect a Workspace account |
| `GET /settings/mail/google/callback` | OAuth redirect | Stores the encrypted tokens and redirects to Settings |
| `POST /settings/mail/google/disconnect` | Admin | Forgets the connected Workspace account |
| `POST /settings/mail/test` | Admin | Sends a test email through the same transport the jobs use: `{ to? }` |
| `GET /audit` | Admin | Audit log with filters |
| `GET /notifications` | Signed in | Your latest 50 notifications |
| `GET /health` | Anyone | Liveness (no details) |
| `GET /system` | Operator | Version, disk, last publish, last backup, job queue |
| `GET /backups`, `POST /backups` | Operator or admin | List recent backup jobs and stored archives, or queue a backup now |

## Operations format

```json
{ "baseRevision": 12, "ops": [
  { "op": "add_block", "index": 1, "block": { "type": "RichText", "props": { "content": { "type": "doc", "content": [] } } } },
  { "op": "update_props", "blockId": "b_7f3k", "props": { "heading": "Keep them warm" } },
  { "op": "move_block", "blockId": "b_9x2m", "toIndex": 0 },
  { "op": "remove_block", "blockId": "b_1aa1" },
  { "op": "set_meta", "title": "Winter appeal 2026", "slug": "winter-appeal" },
  { "op": "set_seo", "description": "Help keep injured street animals warm." },
  { "op": "set_block_css", "blockId": "b_7f3k", "css": "& { outline: 3px solid #b5471d; }" }
] }
```

- New sections get their id from the server.
- `set_block_css` sets or clears the author's CSS on one section. A blank `css` removes it. The text is checked on save. Writing it needs `page.edit`, the same right as editing the section (see Permissions above). Agents draft the same field with the gateway tool `set_block_css`. See [ADR 0019](decisions/0019-custom-css.md).
- The whole batch is applied or none of it is.
- After the batch, the page is validated against the section schemas and the template's allowed sections. **Required** sections are only enforced at submit, so a half-built draft can still be saved.
