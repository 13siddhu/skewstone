---
title: Review and publish
---

# Review and publish

Whoever can edit something publishes it. Nobody waits for a second person.

| Role | Edits and publishes |
| --- | --- |
| Publisher | Pages (publish, take offline, delete, restore) |
| Editor | Pages and page types |
| Approver | Pages, page types, menus, the header, the footer and branding |
| Admin | Everything, including settings |

If you can't edit something, you can't draft it, publish it, or have the AI do it for you.

A page needs its address before it goes live. In the builder, the address box next to Publish must hold the page's address. An agent must confirm that address with the person and send it as `confirm_url`. Both go through the same check.

Publishing writes static HTML into a new release and points the live site at that release. The previous release stays, so an admin can roll back.

nginx serves the live release. Cloudflare sits in front and is purged by cache tag when a page is published. There is no second cache between Cloudflare and nginx.

An agent token belongs to a person and can do exactly what that person can do, through the same checks and the same Publish. It has no rules or switches of its own that widen that. A token can only be narrowed: read-only, rate limits, an IP list, an expiry date, pause and revoke.

Custom CSS follows the edit right of what it sits on: page CSS with the page, brand CSS with the brand. It does not wait for anyone.

A page with no public address (empty, only a GUID, or under the reserved `/_test/` prefix, which is not served) is not live and cannot be published.

Two things still wait for an admin: a new AI personality and a new plugin proposed by an agent.

Next: [Hosting and install](/guide/hosting).
