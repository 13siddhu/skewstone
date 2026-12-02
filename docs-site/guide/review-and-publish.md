---
title: Review and publish
---

# Review and publish

An editor can edit a draft but cannot publish it. An approver, admin, or operator clicks Publish. That is the last gate: there is no separate approval step, and no setting for self-approval. An agent still needs a person to confirm unless its token rules already allow it to publish. The assistant cannot publish.

Approve publishes the page. The builder writes static HTML into a new release and points the live site at that release. The previous release stays, so an admin can roll back.

nginx serves the live release. Cloudflare sits in front and is purged by cache tag when a page is published. There is no second cache between Cloudflare and nginx.

Nothing reaches the public site without that publish step. Agent drafts wait for a person unless a rule on that agent's token says otherwise.

Next: [Hosting and install](/guide/hosting).
