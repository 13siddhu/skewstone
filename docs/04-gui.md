# Builder GUI

**Draft, with the v1 shape decided.** The editor layout, mobile scope and where the AI appears are locked in by [ADR 0008](decisions/0008-editor-shape.md) and [ADR 0012](decisions/0012-ai-panel-screens-v1.md). The journeys this GUI must serve are in [18-user-journeys.md](18-user-journeys.md).

Built with Vue 3, Tailwind and Flowbite / flowbite-vue. The current look, shell and site-part screens are described in [19-admin-redesign.md](19-admin-redesign.md).

## Look and feel

- **Calm and neutral.** The builder has its own quiet look (white and light grey, one accent colour for main actions). Only the canvas and previews use the site's theme.
- **Comfortable density.** 14 to 16 pixel text, generous spacing, large click targets. This is for busy charity staff, not web designers.
- **Plain words** from the [glossary](#glossary). No developer terms on screen.
- **One main action per screen**, always top right ("New page", "Publish").
- **Status always visible** as a coloured label next to every page title, in lists and in the editor header.
- Items a user cannot use are **hidden, not greyed out**.

## Glossary

What staff see, and what it means in the docs and code.

| On screen | In the docs and code |
| --- | --- |
| Section | Block |
| Page type | Template |
| Draft | `draft` |
| Publishing | `approved` |
| Live | `published` |
| Live, with changes | `published` with a newer draft |
| Offline | `unpublished` |
| Publish | Publish the current draft |
| Site parts | Header, footer, menus, banner |
| Assistant | The AI panel and agent |
| History | Versions |
| Bin | Soft-deleted items |
| Look (Brand and Design) | Brand pack and themes |

## GUI map

```mermaid
flowchart TD
  Login["Sign in"] --> Shell["Builder shell<br/>left nav + top bar<br/>(search, notifications, user menu)<br/>no global chat"]
  Shell --> Pages["Pages"]
  Shell --> Parts["Site parts"]
  Shell --> Sections["Sections<br/>types, preview, CSS and defaults<br/>(editors and up)"]
  Shell --> Media["Media"]
  Shell --> Forms["Forms and embeds"]
  Shell --> Approvals["Publish history"]
  Shell --> Brand["Brand and Design 🤖<br/>(editors and up)"]
  Shell --> Templates["Page types 🤖<br/>(admins)"]
  Shell --> Settings["Settings"]

  Pages --> List["Pages list<br/>search, filter, paginate, bin"]
  List --> NewPage["New page with the assistant 🤖<br/>interview, plan, Build a draft"]
  List --> NewPageManual["New page<br/>title and page type"]
  NewPage --> Editor["Edit page 🤖<br/>left rail (Assistant, Add, Outline),<br/>canvas with device switch,<br/>inspector (Section, Page, History)"]
  List --> Editor
  Parts --> PartEditor["Site part editor<br/>(header, footer, menus)<br/>by hand, no assistant"]
  Editor --> Preview["Preview<br/>desktop / tablet / mobile<br/>+ speed score"]
  Editor --> Submit["Publish"]
  PartEditor --> Submit
  Submit --> Publish["Publish progress<br/>build, go live, clear cache"]
  Publish --> Live["Live page link"]
  Publish -.-> Approvals
```

🤖 marks the screens where the **assistant** appears ([ADR 0012](decisions/0012-ai-panel-screens-v1.md)): New page with the assistant (from the Pages list), New page and Edit page for publishers, editors and admins; Page types and Brand and Design for editors and up. The Pages list itself has no chat panel — only the entry point. Each screen starts its own task bound to the one thing being edited. See [12-ai-harness.md](12-ai-harness.md#task-scoped-tools).

### Left nav

| Item | What it holds | Who |
| --- | --- | --- |
| **Pages** | Pages list, page tree and addresses, new page, page editor, system pages such as 404, bin | Editors and up |
| **Site parts** | Header, footer, menus. Later: reusable sections, site banner | Editors and up |
| **Sections** | Every section type, core or plugin, in one screen: the list on the left, a live preview in the middle, and the type's CSS and defaults on the right, with a full-screen button for the preview. See [Sections](#sections) | Editors and up |
| **Media** | Library, upload, processing status, alt text, crops, bin | Editors and up |
| **Forms and embeds** | Register a form or embed by name (Virtuous, YouTube, Vimeo, Google Maps, Calendly, Mailchimp, Eventbrite, Tally, Google Forms, or a generic https iframe) and preview it. Which providers and hosts are allowed is set in Settings > Security | Editors and up |
| **Publish history** | A record of publishes and failures | Editors and up |
| **Brand and Design** 🤖 | Brand pack, contrast checks, favicon from logo, optional logo for dark backgrounds, re-run wizard steps, Design tab for themes, and custom CSS for the whole site ([11-theming.md](11-theming.md)) | Editors and up |
| **Page types** 🤖 | Allowed page types, allowed and required sections per type | Editors and up |
| **Settings** | See below | Admins (Plugins: editors and up; System: operators) |

**Settings sections** (the grid on Settings; each person sees the areas their role allows):

| Section | Contents | Who |
| --- | --- | --- |
| General | Site name, primary domain, title pattern, favicon override | Admin |
| Publishing (rules) | The publishing rule (anyone who can edit a thing can publish it, the assistant and agents too), releases, rollback and the audit log | Admin |
| Integrations | Cloudflare zone and token; email (Google Workspace) | Admin or operator |
| AI | Provider, model and key, caps, and a test call | Admin |
| AI personality | How the assistant writes: tone, spelling, and what it must not invent | Admin |
| Tracking and consent | Named integrations by id: GA4, Tag Manager, Plausible, Cookiebot, plus an opt-in for Cloudflare Web Analytics in the page security policy (off by default; cookieless, no banner). Consent Mode defaults to denied; a built-in banner asks visitors unless Cookiebot is set or consent is turned off ([ADR 0011](decisions/0011-named-tracking-integrations.md)) | Admin |
| SEO and redirects | Editable robots.txt (safe default; if indexing is off, `Disallow: /` always wins), default social image, redirects table | Admin |
| Security | Embed domain allow-list | Admin |
| Plugins | Install, turn on and remove plugins; a plugin's options and CSS ([plugins.md](plugins.md)) | Editor and up |
| Agents | Four tabs: Tokens (every token with its rules, limits, expiry, pause and revoke, and a Make a token button that makes one for you with all the options), Changes (with undo), Activity and Alerts. Tokens for other people are made on Users, see [AI access](#ai-access-tokens-belong-to-people) | Admin |
| Users | Invite people, change roles, deactivate; **AI access** beside each person. On a site other than the first, a brand-new person gets a one-time link (7 days) instead of an email. The operator flag is set through the API by an operator only, on the first site | Admin |
| Sites | Create a new site on this builder (name and optional address name). The creator becomes its first admin | Platform operator |
| Publishing (history) | Recent releases, activity and emergency rollback | Anyone who can read releases |
| Backups | Stored backups and a button to make one now (a portable export is still to come) | Admin or operator |
| System | Version, disk, queue and recent job failures | Operator |

Section types used to live under Settings. They are now on the main menu as **Sections**; the old
`/settings/components` address redirects there, on the same site.

**Top bar:** site name, link to the live site, search (pages, media, sections; Ctrl or Cmd K), notifications bell, user menu (profile, password, notification settings, my assistant memory, sign out). On the left rail, your name opens **Your account** (your own AI access). When the install has more than one site and you belong to several, the site name at the top of the rail is a **site switcher** (see [Several sites](#several-sites)).

### Builder shell wireframe

```
+------------------+--------------------------------------------------------+
| Skewstone        | Site name [View live] [Search  Ctrl K] (bell)  [User v]|
+------------------+--------------------------------------------------------+
| > Pages          |  Pages           [Bin]  [New page with the assistant] [+ New page] |
|   Site parts     |  [Search...........]  Status [All v]  Type [All v]     |
|   Media          |  ------------------------------------------------------|
|   Forms/embeds   |  Title            Status        Last edited     Address|
|   Publish history |  Home             Live          2h ago, Asha    /      |
|   Brand/Design   |  Winter appeal    Draft         5m ago, Sam     -      |
|   Page types     |  About us         Waiting       1d ago, Priya   /about |
|   Settings       |  Volunteer        Live, changes 3d ago, Asha    /volun.|
|                  |                                  < 1 2 3 ... 9 >       |
+------------------+--------------------------------------------------------+
```

## Page editor

The first-party Vue editor (ADR 0014) is in the app: sign in, the pages list, and `/pages/:id`. It has the tabbed left rail (Assistant, Add, Outline), a canvas with the public theme and a Desktop/Tablet/Mobile switch, and a Section/Page/History inspector. Changes are sent as operations within a second, with Saving/Saved, undo, and Keep mine / Use theirs on conflicts. The assistant tab streams a real model when Settings > AI is switched on and a key is saved.

### Layout

```
+---------------------------------------------------------------------------------+
| < Pages  Winter appeal [Draft]  Saved      [Desktop|Tablet|Mobile]  Undo Redo    |
|                                             Preview   [Publish]     |
+--+-------------------+---------------------------------------+-----------------+
|  | Assistant|Add|Outline                                     | Section|Page|History|
|  |                   |                                       |                 |
|  | (one tab open)    |     Canvas at the chosen width        | Fields for the  |
|  |                   |     real sections, site theme         | selected section|
|  | Assistant: chat,  |     click text to type in place       |                 |
|  | progress, cards   |     click a section to select it      | Heading [_____] |
|  | Add: section list |                                       | Photo  [Change] |
|  | Outline: drag to  |                                       |        [Crop]   |
|  | reorder           |                                       | Button [_____]  |
|  | [message box]     |                                       |                 |
+--+-------------------+---------------------------------------+-----------------+
 ^ nav collapsed to icons
```

- **Left rail, tabbed:** Assistant (only where allowed), Add (sections allowed for this page type), Outline (drag, or Alt with up and down arrows, to reorder). One tab open at a time. The rail collapses to icons.
- **Canvas:** the page rendered with the real sections and the site's theme, at the width chosen in the toolbar (Desktop 1280, Tablet 768, Mobile 390). Narrower than the space available, it is centred on grey; wider, it scales down to fit and says so ("Shown at 80%").
- **Inline text:** headings and body text are edited on the canvas. A character counter appears as you near a section's limit. Pasted text is cleaned into the rich text format ([ADR 0010](decisions/0010-zod-versioned-blocks-structured-rich-text.md)).
- **Inspector, tabbed:** **Section** (the selected section's fields, generated from its schema), **Page** (title, address, parent, page type, SEO: title, description, social image, canonical, hide from search engines), **History** (versions). It slides away when nothing is selected, giving the canvas the room.
- **Custom CSS on a section.** The Section tab ends with a closed disclosure, Custom CSS. Whoever can edit the section can write it. The text applies only inside that section. A selector that starts with `&` means the section itself. Open full screen edits the same text, and Escape closes it when the text matches what is saved. In the outline, a section that has custom CSS shows `{ }`.
- **Brand and Design exception.** That screen is colours, type and logos, plus one advanced card, Custom CSS, for the whole site. It is published with the brand. Writing it needs the same right as the rest of Brand and Design (`brand.edit`, Editor and up). Section CSS follows `page.edit`. See [ADR 0019](decisions/0019-custom-css.md).
- **Section toolbar** on the canvas when a section is selected: move up, move down, duplicate, remove, and "Ask the assistant about this section" (pre-fills the chat).
- **Flat sections in v1.** No nesting. Layout choices are options on a section.

### Save, undo and history

- **Autosave.** Every change is sent as an operation within a second ([13-data-model.md](13-data-model.md#versions-drafts-and-autosave)). The header shows **Saving...**, then **Saved**. There is no Save button.
- **Offline.** If the connection drops, changes are kept in the browser and a banner says "You're offline. Your changes will save when you're back." Nothing is lost on a reload.
- **Undo and redo** (toolbar, Ctrl or Cmd Z, Shift Z) work across your own changes in this session, including assistant changes you asked for. Each assistant change line also has its own **Undo**.
- If someone else changed the same thing since, undo explains instead of guessing: "Sam has changed this heading since, so it can't be undone automatically."
- **Two people on one page:** the other person's avatar shows in the header ("Sam is editing"). If you both change the same field, you see "Sam changed this a moment ago" with **Keep mine** and **Use Sam's**.
- **History tab:** a timeline of saved versions (who, when, a summary, "Live" marker). Assistant turns, submissions and publishes are separate entries. **Save a version** with a name is available for "before I try something".

### Assistant states

| State | What the panel shows | Canvas |
| --- | --- | --- |
| Ready | Greeting for the task, 3 suggested prompts | Normal |
| Thinking | "Thinking..." with a soft animation, Stop button | Normal |
| Working | Checklist of steps as they happen, Stop button | Sections being changed glow; you can still scroll and look |
| Checking | "Checking it on a phone and a computer..." | Normal |
| Needs you | An inline card: crop this photo, upload a photo, pick one of these forms | The relevant section is highlighted |
| Done | Short summary of changes, each with Undo; next suggested step | Normal |
| Stopped | "Stopped. Here's what I'd done so far." Changes kept, each with Undo | Normal |
| Limit reached | "That's as far as I can go in one go. Here's what's left." | Normal |
| Monthly budget used | "This month's assistant budget is used up. You can still edit by hand." | Normal |
| Unavailable | "The assistant isn't available right now. Everything else works as normal." Retry | Normal |
| Off-remit | A polite decline and a redirect to what it can do | Normal |

While the assistant is working, typing in the canvas is allowed. If you change something it is about to change, its next step sees your change (it always reads the latest draft).

## Preview

- **Preview** opens the page exactly as it will be published, outside the editor chrome, rendered with the same render bundle as publishing ([ADR 0004](decisions/0004-incremental-publish.md)).
- Toolbar: back to editing, Desktop, Tablet, Mobile (1280, 768, 390), a custom width box, and the speed score with the top hints.
- Renders in an iframe sized to the width, so media queries behave as on a real device.
- **Share preview** (admins): a link that works without signing in, expires after 7 days, can be revoked, and is never indexed. For trustees and partners.

```
+---------------------------------------------------------------------------+
| [< Back to editing]  [Desktop] [Tablet] [Mobile] [ 1024 ]  Speed: 98  [Share] |
+---------------------------------------------------------------------------+
|                                                                           |
|                        page at the chosen width                           |
|                                                                           |
+---------------------------------------------------------------------------+
```

## Publishing

There is no approval step. If you can edit it, you can publish it ([ADR 0005](decisions/0005-rollback-and-approval.md)). The assistant and agent tokens publish the same way, as the person they act for.

1. **Publish** opens a panel: optional note, an automatic change summary (editable), and the checks ([17-testing-and-budgets.md](17-testing-and-budgets.md#checks-before-review)). Blocking problems have **Fix** links, and an **Override** link that asks for a reason (logged) for anyone who may edit.
2. The publish is **pinned to that version**. Editing a page while it is being published is refused until it is live.
3. Publish progress, then a link to the live page.
4. **Publish history** (the old Approvals screen) is the record: who published what, when, how (a person, the assistant or an agent token), the note, the changes and the checks. It is read-only.

Page states and transitions are defined once in [13-data-model.md](13-data-model.md#page-workflow-states).

### Publish history entry

```
+---------------------------------------------------------------------------------+
| Winter appeal   published by Asha, 10 min ago, by hand                           |
+---------------------------------------------------------------------------------+
| [Desktop] [Tablet] [Mobile]     ( ) Preview  (o) Show changes                    |
+-----------------------------------------------------+---------------------------+
|                                                     | Asha's note               |
|   page at chosen width                              |  "New appeal for Dec"     |
|   changed sections outlined,                        | Changes                   |
|   changed words highlighted,                        |  + Hero added             |
|   "Removed: Quote" strip where a section went       |  ~ Heading changed        |
|                                                     |  - Quote removed          |
|                                                     | Checks                    |
|                                                     |  ok Alt text              |
|                                                     |  ! Hero photo 410 KB      |
|                                                     |  Speed 97                 |
+-----------------------------------------------------+---------------------------+
```

- **Show changes** is the default for edits to a live page; **Preview** is the default for new pages.
- Clicking a change in the list scrolls to it.
- Works on a phone: the right column becomes tabs under the preview.

### Publish progress

```
+--------------------------------------------------------------+
|  Publishing Winter appeal                                     |
|  [x] Building        [x] Going live       [ ] Clearing cache  |
|  ...........................................                  |
+--------------------------------------------------------------+
```

Ends with "Live" and **View page**. Menu, header or footer changes say "Updating every page (about a minute)".

## Other screens

### New page with the assistant

Started from the Pages list. The person describes the page, answers three to five short questions (suggested answers as chips, plus free text), reviews a plan ("Here's what I'll build: sections…"), can uncheck sections, then confirms **Build**. The result is a draft — never published — and the editor opens on that page.

```
+---------------------------------------------------------------+
| < Pages   New page with the assistant                          |
+---------------------------------------------------------------+
|  What should this page be?                                    |
|  [ A winter blanket appeal for existing supporters...     ]   |
|                                                 [Continue]    |
|                                                               |
|  Question 2 of up to 5                                        |
|  Who is it mainly for?                                        |
|  [Existing supporters] [New visitors] [Local visitors]        |
|  [ Or write your own answer...                    ]           |
|                                                               |
|  Here's what I'll build: Hero, story, gift amounts,          |
|  progress, trust marks, donation form.                       |
|  [ ] Also save this structure as a reusable page type        |
|                                                 [Build]       |
+---------------------------------------------------------------+
```

**New page** (without the assistant) is still the title-and-page-type modal on the list, for when the assistant is off or the person already knows the type.

### Site parts: menus

```
+---------------------------------------------------------------------------+
| Site parts > Main menu [Live]               [Preview]  [Publish]|
+-------------------------------------+-------------------------------------+
| = Home                         [..] |  Header preview  [Computer][Phone]  |
| = About us                     [..] |                                     |
|     = Our team                 [..] |  [logo] Home  About v  Adopt  Donate|
| = Adopt                        [..] |                                     |
| = Volunteer (draft!)           [..] |                                     |
| [+ Add item]                        |                                     |
+-------------------------------------+-------------------------------------+
```

Header, footer and banner are small structured documents, so their editors are forms (layout, menu, contact, social links, and so on) with a live preview on the right, not the page-section canvas. There is no assistant tab: admins edit these by hand (ADR 0012). Publishing one updates every page (about a minute).

### Media library and item

```
+---------------------------------------------------------------------------+
| Media                                [Search...]  [Type v]  [+ Upload]     |
+---------------------------------------------------------------------------+
| [img] [img] [img] [img] [img] [img]                                        |
| [img] [img] [img]  Drag photos here to upload                              |
+---------------------------------------------------------------------------+

Item panel (right):  preview | Alt text [______] [Suggest] [ ] Decorative
                     Focal point: click the photo | Crops: 16:9 approved
                     Used on: Home, Winter appeal | Size 3200 x 2133 | [Bin]
```

### Crop dialog

```
+-------------------------------------------------------------+
| Crop for: Hero (needs 16:9, at least 1280 x 720)             |
+-------------------------------------------+-----------------+
|                                           | On a computer    |
|     photo with a 16:9 frame you can       | [small preview]  |
|     move and resize (shape is locked)     | On a phone       |
|                                           | [small preview]  |
+-------------------------------------------+-----------------+
|                                  [Cancel]  [Use this crop]  |
+-------------------------------------------------------------+
```

### History

```
History                                  [Save a version]
o  Now          Draft (autosaved)        Asha
o  10:42        Assistant: changed hero  Asha + Assistant
*  Yesterday    LIVE  Approved by Spencer
o  3 Nov        Submitted                Asha
   [View]  [Restore this version]
```

### Setup wizard

```
Step 2 of 5: Site parts                       [Save and finish later]
(1 Brand) (2 Site parts) (3 Page types) (4 Integrations) (5 Preview)
+-------------------------------------+--------------------------------+
| Header style: (o) Simple ( ) Centre | Live preview of header and     |
| Main menu: [list editor]            | footer with your brand         |
| Footer: contact, social, legal      |                                |
+-------------------------------------+--------------------------------+
                                        [Back]  [Next: Page types]
```

### Mobile mode

```
+------------------------+
| Winter appeal  [Live]  |
| [Search pages...]      |
+------------------------+
| page, full width       |
| tap text to edit  ->   |
|  full-screen text      |
|  editor with [Done]    |
+------------------------+
| [Publish]  |
+------------------------+
```

On phones the builder offers: Pages (search and open), text edits, swapping a photo for one already uploaded, Publish history, notifications. Everything else says "Open on a computer to do this."

## Patterns

### Errors and validation

- **Where:** on the field, and on the section in the canvas (a small red marker), never only as a toast.
- **How:** say what happened and what to do, in plain words, with no codes. "This heading is too long. Keep it under 80 characters (it's 94)."
- **Server errors:** "Something went wrong saving that. We've kept your change and will try again." with a reference id for support.
- **Blocking checks** are listed in the submit panel with **Fix** links.

### Empty states

| Screen | Empty state |
| --- | --- |
| Pages (new site) | "No pages yet." [Make one with the assistant] [Pick a page type] |
| Media | "No photos yet. Drag some here." |
| Publish history | "Nothing published yet." |
| History | "This is the first version." |
| Search | "Nothing found for 'wintr'. Try fewer words." |
| Bin | "The bin is empty. Deleted items stay here for 30 days." |

### Loading

- Skeletons for lists and the canvas, not spinners.
- Anything over 2 seconds shows what it is doing ("Making web-friendly sizes...").

### Notifications

In-app (bell) and email ([16-operations.md](16-operations.md#email)): review requested, sent back (with comment), published, publish failed, emergency rollback. Each links straight to the thing.

### Keyboard shortcuts

| Keys | Does |
| --- | --- |
| Ctrl or Cmd K | Search and jump |
| Ctrl or Cmd Z, Shift Z | Undo, redo |
| Ctrl or Cmd Enter | Send to the assistant |
| / | Focus the assistant box |
| Esc | Deselect, close panels |
| Alt Up, Alt Down | Move the selected section |
| Ctrl or Cmd Shift P | Preview |
| ? | Show all shortcuts |

### Accessibility of the builder

The builder itself meets **WCAG 2.2 AA**: everything works by keyboard, focus is always visible, controls are labelled, and reordering never needs dragging.

## Roles

**Access is the only rule** ([ADR 0005](decisions/0005-rollback-and-approval.md), amended 2 December 2026). If you can see and edit something, you can draft it and publish it. There are no approvers and no separate publish permission, and it makes no difference whether the edit comes from a person in the builder, the assistant, or an agent token acting for its owner: all of them go through the same core with the same check, as the same user. Every publish is in the audit log with who did it and `via` (human, ai or token).

**The ladder** (what each can edit, and so publish). Built and stored under these names since 2 December 2026 (migration 0010 made every approver an admin, users and invites alike):

| Role | Edits and publishes |
| --- | --- |
| **Operator** | A flag, combined with any role or none. Everything, on every site, plus System, backups, upgrades and integrations. |
| **Admin** | Settings (site name, domain, integrations, AI keys, tracking, SEO and indexing, security, agent tokens, users, backups, emergency rollback, the audit log) and everything below. |
| **Editor** | Menus, header, footer and banner; Brand and Design (including site-wide CSS); plugins (install, settings and CSS); page types; forms and embeds; deleting media; publish history; and everything below. |
| **Publisher** | Pages: create, edit (including a section's CSS), publish, take offline, delete to the bin and restore. Media upload. The assistant on pages. |

- A page must have an address before it is published, by anyone, through any path (builder, API, assistant, agent). Any address will do, a placeholder included. There is no confirmation step.
- **Operator** detail: full access to everything, content included (edit, publish, unpublish, delete, users, settings), plus System, backups, upgrades and integrations. It is god mode, so a hosting partner's support person can sign in and remove offending content on any site without needing a site role. Only an operator can set or clear the flag. What an operator does is written to the audit log with `operator: true` ([ADR 0007](decisions/0007-single-site-install.md), amended 2 December 2026).

## Sections

The **Sections** screen (`/sections`, editors and up) is where a site's look is set per section type. It has three panes:

- **Left:** every section type, core and plugin.
- **Middle:** a live preview of the selected type, redrawn a moment after typing stops. A button makes the preview full screen (the other two panes hide); the same button brings them back.
- **Right:** the type's **CSS** (checked like custom CSS, scoped to that type) and its **defaults** (a JSON object laid over the type's sample when a section is added).

Saving the CSS updates every section of that type and re-renders the live site. Defaults only fill sections added later; existing sections keep their props. What is stored, the size limits, and how releases pin it are in [11-theming.md](11-theming.md#section-types). Agents use `set_component_style` and `list_components`.

## AI access (tokens belong to people)

An AI token acts as one person, with that person's role on the site: an editor's token can do what the editor can, and
nothing more. A token stops when its person is deactivated, loses the site, or the token is revoked.

- **Admins** open **AI access** next to anyone on Settings, Users to issue, regenerate or revoke a token. Regenerate makes a new secret for the same token (name, access and rules stay) and the old secret stops at once.
- **Everyone** can do the same for themselves on **Your account** (click your name in the left rail). An AI token cannot issue or regenerate tokens, because the secret would reach the AI.
- The secret is stored **hashed**, so it cannot be shown again. It appears once, as a ready-made Claude Code setup line for this site's MCP address. If it is lost, regenerate it.
- Issue, regenerate and revoke are audited. **Settings, Agents** keeps the activity and the changes, with each token labelled "token (person)", and its Tokens tab is where rules, limits, expiry and pausing are set.
- On a multisite install a token belongs to one site: it is made on that site, acts with the person's role **there**, and the MCP address is `/agent/mcp` for the first site and `/agent/s/<slug>/mcp` for another. A token used on a different site gets `401`, which does not say whether that site exists.

Tokens made before this change already had an owner (the person they act as, by default whoever made them), so they
needed no migration and keep working.

## Several sites

With multisite on ([16-operations.md](16-operations.md#multisite), [ADR 0021](decisions/0021-multisite.md)), one install holds many sites and one sign-in works for all of them, with a role on each. The first site stays at the plain paths (`/pages`, `/settings`, ...). Every other site is the same builder under `/s/<slug>/` (for example `/s/harbour/pages`). The **site switcher** lists the sites you belong to (a platform operator sees all of them), reloads the builder on the other site (so nothing cached from one site shows on another). Someone who is not a member of a site gets a 404 there.

A platform operator creates a site from **Settings, Sites** (or `POST /api/v1/sites`): a name, an optional address name, and they become its first admin. Admins invite people from **Settings, Users**. On the first site the invite goes out by email. On any other site, a brand-new person gets a one-time link (`/invite#token=…`), shown once to the admin, valid for 7 days; someone who already has an account is added and can sign in and open that site at once. Operators are made on the first site.

**Settings, Domains** lists the site's addresses. On the first site the list is read-only: that address is set in Settings, General. On any other site, a site admin can add a custom hostname; the screen shows the DNS records to create (a CNAME, or an ALIAS / flattened CNAME for a bare domain, pointing at the built-in address, and a TXT record at `_skewstone.<hostname>`). A platform operator checks those records and puts the address live, or marks it failed. A live custom address can be made the primary; a custom address that is not the live primary can be removed. Cloudflare for SaaS is not built yet.


## Open questions

- Editor base: build our own, decided in [ADR 0014](decisions/0014-first-party-vue-editor.md).
- Exact section toolbar actions beyond move, duplicate and remove.
- Builder UI translation (for example Hindi for staff in India): wanted, and when?
