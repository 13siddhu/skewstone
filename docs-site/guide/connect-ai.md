---
title: Connect an AI by MCP
---

# Connect an AI by MCP

Skewstone has an agent gateway: an MCP server at `/agent/mcp` and the same operations as REST at `/agent/v1`. A chat
AI connected to it can read your site, draft pages and changes, preview them, and publish when you say so.

## 1. Switch it on

Set `SITEBUILDER_AGENT_GATEWAY=1` on the builder and restart. Until then the routes answer 404.

## 2. Make a token

In the builder, open **Settings, Agents** and make a token. Pick the **drafts** preset to let it do what you can do,
or a narrower preset. The secret starts `sbt_` and is shown once. The token acts as you: it can never do more than
your own role allows.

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
