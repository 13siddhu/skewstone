---
title: Several sites
---

# Several sites

One Skewstone install can hold more than one site. It is off by default; whoever runs the server turns it on (see
[Hosting and install](/guide/hosting)). A single-site install works exactly as before.

## What changes for you

- **One sign-in, a role per site.** You sign in once. Each site gives you a role there (publisher, editor or admin), and the builder shows only what that role allows. A person who is not a member of a site gets a "not found" page on it, whether or not it exists.
- **Addresses.** The first site stays at the plain paths, for example `/pages`. Every other site is the same builder under its own prefix, for example `/s/harbour/pages`.
- **Site switcher.** If you belong to more than one site, the site name at the top of the left menu is a drop-down. Choosing another site reloads the builder on that site.
- **Everything is per site.** Pages, media, brand, settings, plugins (and which version of each), published files, backups and AI tokens all belong to one site.
- **AI tokens.** A token is made on a site, for a person, and works on that site's AI address, `/agent/s/<slug>/mcp` (the first site keeps `/agent/mcp`). On any other site it gets `401`. See [Connect an AI by MCP](/guide/connect-ai).
- **Platform operators** can open every site without being a member of it, and can create sites. What they do is recorded in the audit log.

## Not available yet

- A screen for creating a site. A platform operator creates one through the API (`POST /api/v1/sites` with a name and an optional address).
- Inviting a brand-new person straight onto a site.
- A screen for custom domains. For now an operator generates the server's edge file after each site or domain change.

These are planned. Nothing else on this page depends on them.
