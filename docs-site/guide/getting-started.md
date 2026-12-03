---
title: Get started
---

# Get started

Skewstone is an AI-first CMS. Connect ChatGPT, Claude or Grok to your site over MCP and ask for the page you need. It builds a draft from your site's page types, approved blocks and brand. You check it and publish it, and the site goes live as static HTML. The in-app assistant and the editor work on the same drafts.

You need Node 22 or newer.

```bash
npm install
npm run seed
npm run dev
```

`npm run dev` serves the builder at `http://localhost:3000`. `npm run seed` creates a local database and prints a one-off admin password unless you set `SEED_ADMIN_PASSWORD`.

The public demo, when it is running, is a separate copy of the builder at `https://demo-admin.skewstone.com`. The sign-in on that host is published on the marketing page. It is not the password for your own install.

Next: [Connect an AI by MCP](/guide/connect-ai), then the [Editing overview](/guide/editing).
