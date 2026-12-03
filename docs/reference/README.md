# Reference

Facts to look up. Generated files are marked; regenerate them, do not edit them.

| What | Where |
| --- | --- |
| Agent tools, one entry per tool with input schema (generated) | [../agent-gateway-tools.md](../agent-gateway-tools.md) |
| Agent REST API as OpenAPI (generated) | [../agent-gateway-openapi.json](../agent-gateway-openapi.json) |
| Agent gateway switches, tokens, presets, rules, limits | [../agent-gateway.md](../agent-gateway.md) |
| Builder HTTP API | [../14-api.md](../14-api.md) |
| Data model | [../13-data-model.md](../13-data-model.md) |
| Block model; the block list with props is `list_components` over MCP and `shared/blocks/library.ts` | [../03-block-model.md](../03-block-model.md) |
| Plugin format, signing, repository index, plugin environment variables | [../plugins.md](../plugins.md) |
| Environment variables for an install (commented) | [`deploy/env.example`](../../deploy/env.example) |
| Skewstone public hosts (marketing, docs, plugins, demo) | [`deploy/skewstone/README.md`](../../deploy/skewstone/README.md) |
| Public docs reference pages (generated): tools and API | [`docs-site/reference/`](../../docs-site/reference/) |
| Test layers and budgets | [../17-testing-and-budgets.md](../17-testing-and-budgets.md) |

Regenerate: `npm run agent-docs` (tools, OpenAPI, tool count) and `npx tsx scripts/docs-site-gen.ts` (docs-site).
