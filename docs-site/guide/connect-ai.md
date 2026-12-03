---
title: Connect an AI by MCP
---

# Connect an AI by MCP

Skewstone has an agent gateway: an MCP server at `/agent/mcp` and the same operations as REST at `/agent/v1`. A chat
AI connected to it can read your site, draft pages and changes, preview them, and publish when you say so.

## 1. Switch it on

Set `SITEBUILDER_AGENT_GATEWAY=1` on the builder and restart. Until then the routes answer 404.

## 2. Make a token

A token belongs to a person. In the builder, click your name in the left rail to open **Your account**, and under
**AI access** choose **Issue a token**. An admin can do the same for anyone from **Settings, Users, AI access**, for
example when a colleague asks to use their own AI with the site.

The secret starts `sbt_` and is shown **once**, as a ready-made `claude mcp add` line for this site. Only a hash is
stored, so if it is lost you regenerate the token (the old secret stops working at once) rather than read it again. You
can also revoke it there. The token acts as its person, with their role on the site: it can never do more than that
role allows, and it stops if they are deactivated. **Settings, Agents** shows what each token has done, and is where an
admin sets rules, limits and an expiry, or pauses a token.

## 3. Connect your client

Claude Code:

```bash
claude mcp add --transport http skewstone https://builder.example.org/agent/mcp \
  --header "Authorization: Bearer sbt_..."
```

Cursor and other clients configured by JSON:

```json
{ "mcpServers": { "skewstone": { "url": "https://builder.example.org/agent/mcp", "headers": { "Authorization": "Bearer sbt_..." } } } }
```

If your install has several sites, each site has its own address and its own tokens. The first site is `/agent/mcp`;
another site is `/agent/s/<slug>/mcp`. A token made on one site gets `401` on another. The setup line in the builder
already has the right address for the site you are on.

Web connectors (ChatGPT, claude.ai, Grok) run in the provider's cloud. They need the builder's `/agent/` path to be
reachable from the internet and a screen that can send an `Authorization` header; OAuth is not offered yet. A
builder on a private network (for example a tailnet) is reachable only from desktop or command-line clients on that
network.

## 4. Ask for a page

> Make a landing page for our spring open day from the Landing page type: a hero with our hall photo, three
> reasons to come, and a button to the booking form. Draft only.

The AI builds it from your page types and blocks, in one change. Ask it to preview the change, adjust in plain
words, then say "publish it". "Undo that change" puts things back.

Every edit is a draft until it is published. The AI never writes HTML or JavaScript.

Full details, including rules, limits and the safety model, are in the repository:
[agent-gateway.md](https://github.com/unkn0wn1/skewstone/blob/main/docs/agent-gateway.md).
