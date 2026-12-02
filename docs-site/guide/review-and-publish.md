---
title: Review and publish
---

# Review and publish

There are no approvers. If you can see and edit a page, a menu or any other part of the site, you can draft it and publish it, and Publish is the last step. That is the same for a person in the builder, the AI assistant and an AI agent with a token: they all go through the same checks, as the person they act for, and never with more access than that person. Every publish is in the audit log with who did it and how.

Because nothing stops a publish except access, responsibility sits with the person. The AI is told, as a suggestion, to show a preview and get a yes before a big change, several pages or a delete. It is not enforced. You can narrow an agent's token with deny rules, and undo any agent change in one step.

Publishing writes static HTML into a new release and points the live site at that release. The previous release stays, so an admin can roll back.

nginx serves the live release. Cloudflare sits in front and is purged by cache tag when a page is published. There is no second cache between Cloudflare and nginx.

Nothing reaches the public site without that publish step. An agent's drafts stay drafts until it (or a person) publishes them.

Next: [Hosting and install](/guide/hosting).
