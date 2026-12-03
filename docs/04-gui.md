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
| **Media** | Library, upload, processing status, alt text, crops, bin | Editors and up |
| **Forms and embeds** | Registered donation forms (for example Virtuous) and other embeds by name. Only from domains on the allow-list in Settings > Security | Editors and up |
| **Publish history** | A record of publishes and failures | Editors and up |
| **Brand and Design** 🤖 | Brand pack, contrast checks, favicon from logo, optional logo for dark backgrounds, re-run wizard steps, Design tab for themes, and custom CSS for the whole site ([11-theming.md](11-theming.md)) | Editors and up |
| **Page types** 🤖 | Allowed page types, allowed and required sections per type | Editors and up |
| **Settings** | See below | Admins (System: operators) |

**Settings sections:**

| Section | Contents | Who |
| --- | --- | --- |
| General | Site name, primary domain, title pattern, favicon override | Admin |
| SEO and redirects | Editable robots.txt (safe default; if indexing is off, `Disallow: /` always wins), default social image, redirects table | Admin |
| Tracking and consent | Named integrations by id: GA4, Tag Manager, Plausible, Cookiebot ([ADR 0011](decisions/0011-named-tracking-integrations.md)) | Admin |
| Users and roles | Invite, deactivate, roles (Publisher, Editor, Admin). The operator flag is set through the API by an operator only | Admin |
| Integrations | AI provider, model and key; Cloudflare zone and token; email (Google Workspace) | Admin or operator |
| AI | Agent profile, site memory, usage and cost, caps | Admin |
| Security | Embed domain allow-list | Admin |
| Publishing and activity | Releases, site rollback, audit log (including AI tool calls) | Admin |
| Backups and export | Backup status, full export | Admin or operator |
| System | Version, disk, jobs, health, upgrades | Operator |

**Top bar:** site name, link to the live site, search (pages, media, sections; Ctrl or Cmd K), notifications bell, user menu (profile, password, notification settings, my assistant memory, sign out).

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

## Open questions

- Editor base: build our own, decided in [ADR 0014](decisions/0014-first-party-vue-editor.md).
- Exact section toolbar actions beyond move, duplicate and remove.
- Builder UI translation (for example Hindi for staff in India): wanted, and when?

## AI access (tokens belong to people)

An AI token acts as one person, with that person's role on the site: an editor's token can do what the editor can, and
nothing more. A token stops when its person is deactivated, loses the site, or the token is revoked. Admins open **AI
access** next to anyone on Settings → Users to issue, regenerate (new secret, old one stops at once) or revoke a token;
everyone can do the same for themselves on **Your account** (click your name in the left rail). The secret is stored
hashed and shown once, with the Claude Code setup line for this site's MCP address. Issue, regenerate and revoke are
audited. Settings → Agents keeps the activity and changes, labelled "token (person)".

Tokens made before this change already had an owner (the person they act as, by default whoever made them), so they
needed no migration and keep working.
