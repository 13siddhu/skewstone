---
title: Review and publish
---

# Review and publish

An editor submits a page when the draft is ready. An approver checks the preview and approves it, or sends it back. A small team can allow one person to approve their own change. That switch is off unless an admin turns it on.

A publisher is the exception. A publisher can create and edit pages and publish their own page with no second person. A publisher cannot change templates, branding, menus, the header, the footer or settings. For everyone else the self-approval switch works as before.

Approve publishes the page. The builder writes static HTML into a new release and points the live site at that release. The previous release stays, so an admin can roll back.

nginx serves the live release. Cloudflare sits in front and is purged by cache tag when a page is published. There is no second cache between Cloudflare and nginx.

Nothing reaches the public site without that publish step. Agent drafts wait for a person unless a rule on that agent's token says otherwise. A token can belong to a person, and it never does more than that person's role allows. If that role can publish pages, the agent can publish a single page by itself only after the person confirms the exact live address.

Next: [Hosting and install](/guide/hosting).
