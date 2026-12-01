---
title: Review and publish
---

# Review and publish

Whoever can edit something publishes it. Nobody waits for a second person.

| Role | Edits and publishes |
| --- | --- |
| Publisher | Pages |
| Editor | Pages and page types |
| Approver | Pages, page types, menus, the header, the footer and branding |
| Admin | Everything, including settings |

If you can't edit something, you can't draft it, publish it, or have the AI do it for you.

A page needs its address before it goes live. In the builder, the address box next to Publish must hold the page's address. An agent must confirm that address with the person and send it as `confirm_url`. Both go through the same check.

Publishing writes static HTML into a new release and points the live site at that release. The previous release stays, so an admin can roll back.

nginx serves the live release. Cloudflare sits in front and is purged by cache tag when a page is published. There is no second cache between Cloudflare and nginx.

An agent token belongs to a person and can do what that person can do. A rule on the token, or always-allow, can still publish a change without the address confirmation. Custom CSS is the one thing that still waits for a person: it shows up under Approvals, and the self-approval switch in Settings > Workflow only applies there.

Next: [Hosting and install](/guide/hosting).
