# 0022: Preview links: read-only draft links for people without a builder sign-in

- **Status:** Accepted (Spencer, 3 Dec 2026: "I will go with all of your recommendations!")
- **Date:** 2026-12-03
- **Touches:** [0007](0007-single-site-install.md) (Cloudflare Access in front of the builder), [0018](0018-agent-gateway.md) (tokens), [15-security.md](../15-security.md#preview-links).

## Context

Every draft preview needed a builder sign-in, and the builder sits behind Cloudflare Access. A trustee, a comms lead
or a partner charity could only see a draft if they got an account or a screenshot (gap G12).

## Decision

A builder user can make a **preview link**: `https://<preview host>/s/<link>`. It is read only and shows the draft as
the publish renderer will draw it.

- **D1: a separate hostname.** Links are served from their own host with no Access in front. nginx passes only `/s/`
  there, strips cookies and credentials, and marks the request. The page never shares an origin with the builder, so
  it can never use a builder cookie or call the admin API. The builder host refuses `/s/`.
- **D2: pinned.** Making a link seals the draft head, and the link stores those version ids. Later edits never show
  through an old link. The banner says when a newer draft exists.
- **D3: people only.** Agent tokens and the assistant cannot make, list or end links.
- **D4: 7 days by default, 30 at most.** A link also ends when it is revoked, when the page goes live (it then points
  at the live page), when the page is binned, when an agent change is published, discarded or undone, or when the
  person who made it is deactivated or loses the right. A password change does not end links: they belong to the
  draft, not to a session.
- **D5: who can share.** Whoever can edit the page (publisher and up). Agent changes: admins only, as their previews
  already were.
- **Off by default.** An admin turns it on in Settings, Security. `SITEBUILDER_PREVIEW_LINKS=0` switches it off
  whatever the setting says. Links also need `SITEBUILDER_PREVIEW_ORIGIN` and `PREVIEW_HOST`.

Only the SHA-256 of the 32-byte secret is stored; the link is shown once. Views are counted and the first is audited.
No visitor addresses are stored.

## Consequences

- Production needs a DNS name (or tunnel route) for the preview host with **no** Cloudflare Access policy. That is an
  operator step, separate from the code.
- Anyone who has a link can copy what it shows. The design limits how far and how long a link works; it cannot stop the
  person it was sent to from passing on what they saw.
- Embedded forms and videos are placeholders in a preview, and analytics never load, so a preview can't take a real
  donation or tell a third party about the draft.
