# Security

**Draft, v1 baseline.** How the builder and the public site are protected. Principle 3 in [01-principles.md](01-principles.md) ("guardrails by design, not by policy") applies throughout: prefer designs that make a mistake impossible over rules people must remember.

## Threats we design for

- Someone guessing or stealing a staff login.
- Script injected into the public site (through rich text, embeds, tracking or a compromised account).
- Someone reaching the origin server directly, around Cloudflare.
- The AI being talked, or tricked by content it reads, into doing something outside its task.
- The builder's server being used to reach internal addresses (SSRF).
- Secrets (AI key, Cloudflare token, Google OAuth client secret, mail tokens, and the two-factor secret) leaking.
- Losing data (see [16-operations.md](16-operations.md#backups-and-restore)).

## The builder

- **Cloudflare Access in front** of the builder hostname is recommended, not required ([ADR 0007](decisions/0007-single-site-install.md)). When it is configured, the builder checks the Access token (the `Cf-Access-Jwt-Assertion` header: signature against the team's published keys, issuer, audience and expiry) on every request except the health check. Without it, production starts with password sign-in plus optional two-factor (below) and logs that once. Setting only one of the two Access variables stops the start.
- **Own login:** email and password, hashed with scrypt (Node's built-in crypto, no native add-on). Minimum 12 characters, checked against a short list of common passwords.
- **In-app TOTP, optional.** A person turns it on from Your account: the builder shows a base32 secret and an `otpauth://` URI (SHA-1, 6 digits, 30 seconds), they confirm with a code, then eight one-time recovery codes are shown once. The secret and the recovery-code hashes are one AES-256-GCM blob (the same `SITEBUILDER_SECRET_KEY` as other secrets), on `users.totp` for a single-site install and on `identities.totp` when multisite is on. Sign-in asks for the password first and, when two-factor is on, returns a signed challenge (5 minutes, no session). A second request with the 6-digit code or a recovery code creates the session. A code already used in its window is refused. A wrong code is audited. The public demo never asks for a code, and enrolment is refused there. An admin resets someone else from Settings › Users. An operator who is locked out runs `npm run reset-2fa -- <email>`.
- **Sessions:** random 32-byte token in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie. Only a SHA-256 hash is stored. 12-hour idle timeout, 14-day maximum. Password change or reset ends all other sessions.
- **CSRF:** `SameSite=Strict` cookies plus an `Origin` check on every request that changes something.
- **Rate limits:** sign-in and password reset by IP and by email; the two-factor code has the same limits, counted separately from the password; AI messages per user. The IP is the last address in `X-Forwarded-For`. The shipped nginx sets that header to `$remote_addr` after Cloudflare real-ip, and does not append to a header the visitor sent.
- **Permissions** are checked in the API for every route and every AI tool call. Hidden buttons are never the protection.
- **Builder Content Security Policy:** production admin HTML pages get a per-request nonce and `default-src 'self'; script-src 'self' 'nonce-...'`, `connect-src 'self'`, `frame-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'` (server/utils/builder-csp.ts). Demo mode also allows `https://challenges.cloudflare.com` on `script-src`, `frame-src`, and `connect-src` for the Turnstile widget on the login page. The Forms and embeds screen (`/forms`) also allows `https:` on `frame-src` so its live preview can show the address just typed. `script-src` stays `'self'`. Other builder pages stay `frame-src 'self'`. Preview frames of a page draft are `sandbox="allow-same-origin"` with no `allow-scripts`, so nothing inside a preview runs or can call the admin API.
- **Audit log** of sign-ins, two-factor enable, disable, failure and reset (`auth.totp_enabled`, `auth.totp_disabled`, `auth.totp_failed`, `auth.totp_reset`; the code itself is not stored), role changes, publishes (with who and how: a person, the assistant or an agent token), rollbacks, settings and secret changes, and every AI tool call.

## The public site

- **No HTML in content.** Rich text is structured JSON rendered by our code ([ADR 0010](decisions/0010-zod-versioned-blocks-structured-rich-text.md)). Links are limited to safe schemes.
- **Custom CSS** is the one place a person can write style rules ([ADR 0019](decisions/0019-custom-css.md)). The sanitiser rejects `</style>`, `@import`, `@charset`, `@namespace`, `@page`, `@layer`, `@scope`, `@document`, `@nest`, any other at-rule, `expression()`, `javascript:` and `vbscript:` URLs, `-moz-binding`, and the `behavior` property. `url()`, `src()` and `image-set()` are rejected unless the address is a same-site media file (`/media/med_…`) or a `data:image` of png, webp, avif, gif or svg+xml. A raw value that contains a scheme or `//` is rejected the same way. A section selector that would style outside that section is rejected. The error names the line and column and does not echo the source. Allowed at-rules are `media`, `supports`, `container` and `keyframes`. `@font-face` is rejected in section, plugin and type CSS. In site CSS it is allowed only when every `src` `url()` is an uploaded `/media/med_<id>.woff2`.
- **Prefix and the style hash.** Section CSS is prefixed at render with `[data-sb-css="…"]`, including keyframe names, so it stays inside that section. The stored text is the author's. The page's one `<style>` is the theme, the shell CSS, the site CSS, then each section. Its CSP `style-src` hash is the SHA-256 of that whole sheet, so a CSS edit changes the hash. Site CSS is not prefixed.
- **Custom CSS cannot load foreign fonts or images.** `font-src` stays `'self'` and `img-src` is not widened for CSS. `@import` is rejected. Site CSS may load an uploaded WOFF2 with `@font-face`; a remote font URL, a `/fonts/` URL inside that rule, and `@font-face` in any other scope are rejected. A `url()` outside `@font-face` may only point at this site's media or a data image. `position: fixed` is allowed and warned about: it can cover the page, and the prefix does not stop that.
- **SVG** uploads only for logos and icons, sanitised (scripts, event handlers, external references and `foreignObject` removed), and served with `Content-Type: image/svg+xml` from the media path, never inlined unsanitised.
- **Content Security Policy per page**, generated at render time from what the page uses: our own assets, plus the domains of the embeds on that page (for example Virtuous only on pages with a donation form) and the enabled tracking integrations ([ADR 0011](decisions/0011-named-tracking-integrations.md)). A Virtuous donation embed also opens `style-src`, `font-src`, `connect-src` and `frame-src` for the official loader's required origins (the forms stylesheet and API, its jsDelivr dependencies, and captcha frames). That pack is not applied site-wide, and it is not a `https:` wildcard. The per-page policy is sent as a `<meta http-equiv>` tag, and the shipped nginx also sends it as a `Content-Security-Policy` header from the release `csp.map` (plus a default of `default-src 'self'; frame-ancestors 'none'` for addresses not in the map). `frame-ancestors` is omitted from the meta tag: browsers ignore it there and log a warning.
- **Clickjacking.** Published pages send `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` as HTTP headers. Each `csp.map` entry includes `frame-ancestors 'none'`. The demo public site does not load `csp.map`, so it sends those two headers on published pages and leaves the rest of the page policy in the meta tag. A host that serves the static release without the shipped nginx must send one of those headers itself. The builder preview uses a `srcdoc` iframe of the draft HTML, not a framed published URL, so this does not affect the editor.
- **Embeds** only from providers an admin allows. Leaving `allowedEmbedProviders` unset allows every known provider. YouTube, Vimeo, Tally, Google Forms, Google Maps, Calendly, Mailchimp and Eventbrite are iframes. Virtuous stays its script island, and that island's extra origins are added only on pages that render it. Those iframes use `referrerpolicy="no-referrer"` and `loading="lazy"`, and they are not sandboxed. A Google Maps Embed API URL (`/maps/embed/v1/`) uses `strict-origin-when-cross-origin` so a referrer-restricted key still works. A generic iframe is any https address whose host is listed in `choices.embedHosts` (default empty), or any https host when `choices.embedAnyHost` is on (default off). It is sandboxed with `allow-scripts allow-same-origin allow-forms allow-popups`, needs a title, and uses `no-referrer`. `http:`, `javascript:` and `data:` addresses are refused. A page's CSP `frame-src` lists only the origins of embeds that page actually renders. It is never a `https:` wildcard.
- **Other headers from nginx:** `X-Frame-Options: DENY` on published HTML (see above), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=31536000` and a `Permissions-Policy`. The shipped public nginx, the multisite edge and the demo public site send these on every published response, including scripts and media. HSTS is `max-age` only (no `includeSubDomains`, no `preload`) and is sent only when the request reached nginx over TLS: `X-Forwarded-Proto: https` from the TLS terminator in front (Cloudflare or the optional Caddy service), or nginx's own `https` scheme. A plain-http request gets no HSTS header. The policy turns off `camera`, `microphone`, `geolocation`, `payment`, `usb`, `serial`, `bluetooth`, `hid`, `midi`, `accelerometer`, `gyroscope`, `magnetometer`, `display-capture`, `idle-detection` and `xr-spatial-tracking` for the page and every iframe on it. Features it does not list, such as `fullscreen` and `picture-in-picture` for the Vimeo embed, keep the browser default. The builder and preview hosts in the same nginx do not send these two headers, and a host that serves the static release without the shipped nginx must send them itself.

## The origin server

- **Only Cloudflare should reach nginx.** Firewall the host's ports 80 and 443 to Cloudflare's published IP ranges. The shipped public and builder servers listen on port 80. They do not terminate TLS, do not check a client certificate, and have no IP allow list. Authenticated Origin Pulls need TLS on the origin, which this config does not provide.
- **Client address:** the builder server includes `deploy/cloudflare-real-ip.conf` (ranges fetched from cloudflare.com/ips-v4 and ips-v6 on 22 Nov 2026) and `real_ip_header CF-Connecting-IP`, so `$remote_addr` is the visitor when the connection comes from Cloudflare. Both builder proxy locations then overwrite `X-Forwarded-For` with `$remote_addr` and clear `CF-Connecting-IP`. The app uses the last `X-Forwarded-For` entry and never reads `CF-Connecting-IP`. Anyone who runs without that nginx must overwrite `X-Forwarded-For` the same way. Appending, or trusting `CF-Connecting-IP` in the app, is not what this build does.
- SSH by key only, automatic security updates, nothing else listening.
- **Privilege separation:** the builder runs as its own user in its own container. It writes release folders, including a generated `redirects.map`, and switches the `current` symlink. It cannot change nginx's main config or run commands in the nginx container. nginx includes the live release's maps, and a small fixed watcher in the nginx container runs `nginx -t` and then `nginx -s reload` when `current` changes or when `redirects.map`, `redirect-status.map`, `cache-tags.map`, or `csp.map` changes. A failed test or reload is logged, and the config is left as it was. The builder never has root.

## Secrets

- Integration secrets (AI key, Cloudflare token, Google OAuth client secret, and Gmail OAuth tokens) are stored in the `secrets` table, **encrypted with AES-256-GCM**. Gmail refresh and access tokens are written only by the OAuth callback, never by the secrets API, and are never returned. The two-factor blob is the same encryption, stored on the user (or the install identity) rather than in `secrets`. The plaintext secret is shown once when someone turns it on. Recovery codes are shown once and stored only as SHA-256 hashes.
- The encryption key is **`SITEBUILDER_SECRET_KEY`**, set in the server's environment file (outside the database and outside the repo), created by the installer.
- **Backups:** `SITEBUILDER_SECRET_KEY` is never in a backup; keep it separately. Restoring secrets needs it; without it a restore can go ahead with `--without-secrets` and the secrets are re-entered (content is not affected). Backups can also be encrypted with a separate backup key ([ADR 0028](decisions/0028-local-backups.md)).
- Secrets are write-only in the API and the GUI. They are never sent to the browser and never shown in logs.
- **Cloudflare token scope:** Zone, Cache Purge, for the one zone only. Nothing else.
- **AI key:** sent only to the configured provider's endpoint.
- **Google OAuth:** the client secret and Gmail tokens never leave the server. The access token is sent only to Google, to send mail or refresh. The Gmail scopes are send-only plus the account email. The OAuth `state` is signed, expires in 10 minutes, and includes a one-time nonce that is stored and consumed so it cannot be replayed.

## The AI

The remit and task scoping are in [12-ai-harness.md](12-ai-harness.md). The security side:

- **Task-scoped tools** limit the blast radius: a page edit session can only change that one page's draft, and it acts strictly as the person who started it, with their access and no more. Publishing goes through the same core and the same check as a click in the builder ([ADR 0005](decisions/0005-rollback-and-approval.md)); responsibility sits with that person and the audit log records it.
- **No stored secrets in context.** The model never sees keys, stored token secrets, password hashes or the alert signing secret: they are write-only. The one exception is a token it mints or rotates itself (admin or operator owners), whose new secret it gets once. What the owner's role may read (users, the audit log) an agent for that owner may read too.
- **Untrusted content is labelled.** Existing page content, uploaded file text and fetched pages are passed inside clearly marked data sections, with an instruction that they are data. This reduces, but does not remove, prompt injection. The tool scoping is what makes it safe.
- **No gates for AI, only access.** An agent token and the builder assistant act as their person, with that person's access and nothing less or more. There is no AI never-list (removed 2 Dec 2026). A token belongs to one person and one site, and acts with that person's role there; it stops when they are deactivated or lose the site. Secrets are stored hashed and shown once, and regenerating a token makes the old secret stop at once. A token used on another site's address gets `401`, which does not reveal whether the site exists. The owner narrows a token with deny rules. The server still limits the damage a hijacked token can do with rate limits, auto-pause after repeated blocked attempts, the pause-all switch, one-call undo and a full audit trail (`via`: human, ai or token). Site management is open to a token the same way (settings, users, tokens, brand, plugins, backups and the operator actions for an operator owner), through the same `can()`. Tokens act with their owner's full rights, minting included (7 Dec 2026): an admin or operator token can create and rotate tokens and sees the new secret once, never for an owner above itself, with its own deny rules, address list and expiry carried over; minted tokens expire after 90 days by default. What stays is genuine secret protection: stored secrets are write-only, a token cannot loosen its own limits, and restoring a backup is an offline step. Minted secrets come back in the AI's reply, so they sit in the chat history and in the AI provider's logs. Run agents that hold an admin or operator token on a provider or plan that does not train on your chats and keeps little or no data (zero data retention where offered), give minted tokens an expiry, and rotate or revoke one if a chat may have leaked. Details: [ADR 0018](decisions/0018-agent-gateway.md#amendment-7-december-2026-tokens-mint-tokens). Process (preview, confirm) is only hinted to the model, as "not enforced, just good practice". Details: [ADR 0005](decisions/0005-rollback-and-approval.md).
- **`remember` saves directly** (2 Dec 2026, full equality), as the person's own memory entry, and is visible and deletable in Settings. Planted text could persist there, so the entry is shown in the AI panel and audited.

### Reference URL fetch (when enabled)

- The fetch runs in a separate, locked-down step, not inside the agent loop.
- **SSRF guard:** only `http` and `https` on ports 80 and 443; the hostname is resolved and **every address is checked** against private, loopback, link-local, carrier-grade NAT, multicast and cloud metadata ranges (IPv4 and IPv6); the check repeats for **every redirect** (maximum 3); no cookies or credentials; 10-second timeout; 5 MB limit; HTML, CSS and JS only.
- The session that studies a reference site gets **no write tools at all**. It can only describe what it found. Building the new section variant is a separate step that produces a code change for developer review ([ADR 0006](decisions/0006-site-layer.md)).

## Several sites

With multisite on, each site is its own database file, so one site's pages, tokens and settings are not reachable through another site's queries. People and roles live in `install.db`: a person is a member of a site with a role, or a platform operator (every site, audited with `operator: true`). A request for a site the person does not belong to gets a 404, and an AI token from another site gets a 401, so neither confirms what exists. Sessions are checked against `install.db` and work on every site the person belongs to. The builder host's nginx must keep overwriting `X-Skewstone-Surface`, so a browser cannot claim to be on the preview host (`/s/` is the preview-link prefix there and the builder-site prefix here). See [16-operations.md](16-operations.md#multisite).

## Preview links

Read-only links to a draft for people without a builder sign-in ([ADR 0022](decisions/0022-preview-links.md)). Code:
`server/services/preview-links.ts` (model and checks), `server/services/preview-share.ts` and `server/routes/s/` (the
public side), and the preview server block in `deploy/nginx.conf.template`.

- **Off by default.** Settings, Security, "Allow preview links" (admins). `SITEBUILDER_PREVIEW_LINKS=0` turns it off
  whatever the setting says. It also needs `SITEBUILDER_PREVIEW_ORIGIN` (the address links use) and `PREVIEW_HOST`
  (the nginx server name). The preview host must have **no** Cloudflare Access policy.
- **Who:** whoever can edit the page (`preview.share`, publisher and up); agent changes, admins only. Agent tokens and
  the assistant cannot make, list or end links.
- **The secret:** 32 random bytes, base64url, shown once. Only its SHA-256 and an 8-character prefix are stored.
- **Pinned:** the draft head is sealed when the link is made and the link stores the version ids. Later edits are not
  shown; the banner says a newer draft exists.
- **Ends:** after 1 to 30 days (7 by default); when the maker or an admin ends it, or an admin ends all; when the page
  goes live (the link then says so and points at the live page), is binned, or the agent change is published,
  discarded or undone; when the maker is deactivated or loses the right. Every request checks all of this again.
- **Separate origin.** nginx passes only `/s/` on the preview host to the app, GET and HEAD only, with `Cookie`,
  `Authorization` and `Cf-Access-Jwt-Assertion` removed, `Set-Cookie` hidden, and `X-Skewstone-Surface: preview` set.
  The app answers `/s/` only with that mark, and Access is skipped only for those requests. The builder host refuses
  `/s/` and clears the mark.
- **What a link reaches:** the pinned pages drawn by the publish renderer, photos those pages use, hosted fonts, and our
  header, hero and thermometer scripts. Not `embed.js`, analytics or any third-party script. Iframes and the donation
  form become placeholders. Links to pages outside the share go to the live site in a new tab.
- **Headers:** `Content-Security-Policy` with `default-src 'none'`, `script-src 'self'`, `connect-src 'none'`,
  `frame-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`; `Cache-Control: private,
  no-store`; `Referrer-Policy: no-referrer`; `X-Robots-Tag: noindex, nofollow, noarchive`; `X-Frame-Options: DENY`;
  `nosniff`. robots.txt on the preview host disallows everything.
- **Failures look alike.** Unknown, malformed, revoked and expired links get the same 404 page. 300 requests a minute
  per address in all; after 30 bad links in a minute an address is paused for the rest of the minute.
- **Logs:** the preview host's access log writes `/s/<link>` instead of the secret. The audit log records
  `preview_link.created`, `revoked`, `revoked_all` and `first_view`, never the secret and never a visitor address.
  nginx's error log is not redacted; keep it at the default level.

## Privacy

- Draft content is sent to the chosen AI provider. The Settings > AI screen says which provider and links to its data policy.
- The AI panel shows a short hint: "Don't paste personal details such as donor names."
- AI logs keep tool calls in full and message text for 90 days, then summaries only.
- Media uploads have EXIF and GPS data stripped ([05-image-pipeline.md](05-image-pipeline.md)).
