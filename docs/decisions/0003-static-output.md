# 0003: Static output served by nginx

- **Status:** Accepted
- **Date:** 2026-11-16

## Context

Speed and simplicity are the top principles. Rendering pages on each request needs an app server running for the public site, adds failure points and is slower than serving files.

## Decision

Published sites are **fully static**: HTML, CSS, JS and media generated at publish time and served by plain **nginx**. Deploys are atomic (build into a new release folder, then switch a symlink).

## Consequences

- Very fast pages and a tiny attack surface for the public site.
- The public site keeps working if the builder is down.
- Rollback is switching the symlink back to an earlier release.
- Anything dynamic (donation forms, search, sign-ups) must come from embeds or small client-side islands, not server code on the public site.
- Publish time grows with site size. Partial rebuilds of changed pages are needed for larger sites. (Addressed by [ADR 0004](0004-incremental-publish.md): compile once, render only changed pages.)

## Amendment, 7 Dec 2026

Dynamic pieces stay embeds or small client-side islands. The built-in presets (YouTube, Vimeo, Google Maps, Calendly, Mailchimp signup, Eventbrite, Tally, Google Forms) are iframes only. No third-party script is added for them. Eventbrite is the checkout iframe at `/checkout-external?eid=`. There is no widget script. If Eventbrite refuses to be framed, the visitor sees that inside the frame.

A generic iframe frames an https URL. The owner lists hostnames in `choices.embedHosts` (default `[]`) or turns on `choices.embedAnyHost` (default `false`). `http:`, `javascript:` and `data:` stay refused. The generic frame is sandboxed (`allow-scripts allow-same-origin allow-forms allow-popups`) and needs a title.

CSP `frame-src` gains an origin only on pages that render that embed. A site that uses no embeds keeps `frame-src 'none'`.
