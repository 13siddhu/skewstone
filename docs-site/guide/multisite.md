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
- **Create a site.** A platform operator opens **Settings, Sites**, types a name (and optionally an address name, used in `/s/<slug>` and the built-in hostname) and chooses Create site. They become the first admin and can open it in the builder straight away. The same call is `POST /api/v1/sites`.
- **Invites.** On each site, **Settings, Users** is where you invite people. If they already have an account, they can sign in and open that site at once. If they are new, and you are on a site other than the first, you are shown a one-time link (`/invite#token=…`) to send them: it works once, for 7 days, and they set a name and password on that page. (The first site still sends the invite by email.) The token is stored hashed and is not shown again.
- **Platform operators** can open every site without being a member of it, and can create sites. What they do is recorded in the audit log. Operators are made on the first site.

## Addresses

**Settings, Domains** lists this site's addresses. The first site's address is set in **Settings, General**, so that list is read-only. On any other site, an admin can add a custom hostname. The screen shows the DNS records to create: a CNAME pointing at the site's built-in address (or an ALIAS / flattened CNAME for a bare domain such as `example.org`), and a TXT record at `_skewstone.<hostname>` that proves the domain is yours. The new address stays waiting for DNS until a platform operator checks those records and puts it live, or marks it failed. An admin can make a live address the primary (the others redirect) or remove a custom address that is not the live primary.

Built-in addresses such as `<slug>.example.org` already work when the wildcard DNS and edge config are in place.

## Not available yet

- Cloudflare for SaaS (automatic DNS checks and certificates). Confirmation is done by hand today.
