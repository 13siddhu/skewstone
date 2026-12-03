# How to share a draft with a preview link

**Type:** how-to. Decision and threat model: [ADR 0022](../decisions/0022-preview-links.md).

A preview link lets someone without a builder login see a draft exactly as it will publish. It is read only, pinned
to the draft as it was when you made the link, and ends after 7 days by default (30 at most).

## Turn the feature on (admin, once)

1. On the server, set both of these in `.env` and restart:

   ```
   PREVIEW_HOST=preview.example.org
   SITEBUILDER_PREVIEW_ORIGIN=https://preview.example.org
   ```

   The preview host is its own hostname, with no Cloudflare Access in front. nginx passes only `/s/` there and
   strips cookies. Never reuse the builder hostname.
2. In the builder: **Settings, Security, Preview links**: on.

`SITEBUILDER_PREVIEW_LINKS=0` switches the feature off whatever the setting says (the kill switch).

## Make a link

Open the draft page, press **Share**, choose how long it lasts, and copy the link. It is shown once. Anyone who can
edit the page can share it (publisher and up). Agent tokens and the assistant cannot make links.

## See and end links

The Share panel lists the page's active links with their expiry and view count. **Revoke** ends one at once. A link
also ends when the page goes live (it then points at the live page), when the page is binned, or when the person who
made it loses access.

## What the viewer sees

The draft, drawn by the publish renderer, with a banner saying it is a preview and, if the draft has changed since,
that a newer draft exists. Search engines are told not to index it.
