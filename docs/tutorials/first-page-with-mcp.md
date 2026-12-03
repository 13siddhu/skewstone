# Tutorial: your first page from a chat, over MCP

**Type:** tutorial (learning by doing). **Time:** about 20 minutes. **You need:** a running Skewstone builder you
can sign in to as an admin, and an MCP client that can send a header (Claude Code is used here; any client that
accepts a URL and an `Authorization` header works).

By the end you will have connected a chat AI to your site, asked it for a page, checked the draft and published it.
Skewstone is AI-first: the chat does the building, the admin screens are there to check and adjust.

## 1. Switch the agent gateway on

On the server, in the install's `.env`:

```
SITEBUILDER_AGENT_GATEWAY=1
```

Restart the builder (`docker compose up -d`). Check it answers: `curl -s https://<builder>/agent/v1/site` should
return `401` (a token is needed), not `404`.

If the builder is behind Cloudflare Access, the AI cannot sign in through Access. Open just `/agent/` first:
[agent-gateway.md, Cloudflare Access](../agent-gateway.md#cloudflare-access). If the builder is on a private
network such as a tailnet, the client must run on a machine on that network; see
[how-to/connect-mcp.md](../how-to/connect-mcp.md#private-installs-a-tailnet-door).

## 2. Make a token

In the builder: **Settings, Agents, New token**. Name it after the client ("Claude Code, Spencer's laptop"), pick
the **drafts** preset and an expiry. The secret (`sbt_...`) is shown once; copy it.

A token acts as you, with exactly your access. It cannot do more than you can, and deny rules can narrow it.

## 3. Connect the client

```bash
claude mcp add --transport http skewstone https://<builder>/agent/mcp \
  --header "Authorization: Bearer sbt_..."
```

Start a chat and ask: *"What can you do on this site?"* The AI calls `get_site` first and tells you the site name,
your role and what the token may do.

## 4. Ask for a page

Try:

> Make a landing page for our spring open day. Use the Landing page type, a hero with our usual photo of the hall,
> three short reasons to come, and a button to the booking form. Draft only, don't publish yet.

The AI reads the page types (`list_page_types`), the blocks it may use (`list_components`) and builds a draft in
one **change** (`create_page` or `create_pages`). It never writes HTML or JavaScript; every section is one of your
site's approved blocks, in your brand.

## 5. Check it

Ask for the preview: *"Show me what this change does."* (`preview_change`). Open the preview link it gives you in
the builder, or open **Pages** and the new draft. Ask for edits in plain words ("shorter heading", "swap the
photo") until it is right. Each edit lands in the same change.

To show someone without a builder login, make a **preview link** from the page (see
[how-to/preview-links.md](../how-to/preview-links.md)).

## 6. Publish

> Publish it.

The AI calls `publish_change`. The page is static HTML on your server within seconds. If you change your mind:
*"Undo that change."* (`undo_change`) builds a new change that puts things back.

## What you learned

- The gateway is off until you switch it on; a token is the only way in, and it acts as its owner.
- Every edit is a draft inside a change; publishing is a separate, explicit step.
- The AI builds only from your page types, blocks and brand.

Next: [how-to/connect-mcp.md](../how-to/connect-mcp.md) for other clients, and
[agent-gateway.md](../agent-gateway.md) for rules, limits and the safety model.
