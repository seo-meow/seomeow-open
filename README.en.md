# SeoMeow Open

The open part of SeoMeow: extension registry, SDK, MCP server, a "your channel on your site" embed widget and an extension template.

[Русская версия](README.md)

SeoMeow turns a Telegram channel into an SEO-friendly blog. This repository gives developers and AI agents access to a channel's public data and a way to add their own extension. Extensions run as external services or widgets on top of the public API; third-party code never runs inside the SeoMeow core.

Phase 0: read-only public API, no changes to the SeoMeow core.

## What's inside

| Path | What it is |
|---|---|
| `registry/` | extension catalog: manifest JSON Schema, manifests, validator, `registry/index.json` build |
| `packages/sdk` | `@seomeow/sdk`: typed client for the public API (`/api/v1`), manifest types, webhook signature verification |
| `packages/embed` | `@seomeow/embed`: a channel feed on any website (`<seomeow-feed>`, `<script>`, iframe) |
| `packages/mcp` | `@seomeow/mcp`: MCP server for Claude, Cursor and other agents (stdio) |
| `templates/extension` | extension template: manifest plus a minimal Node service |
| `site/` | marketplace showcase (`npm run site:build`); address after deploy: https://extensions.seomeow.com (not final yet) |
| `docs/` | guides: embed, MCP, building an extension |

## Public API

Every channel has a blog at `https://<channel>.seomeow.com`. The subdomain is the Telegram channel username, lowercased, with `_` replaced by `-` (`Alexandr_Palchikov` → `alexandr-palchikov`). The blog's public API needs no key and sends `Access-Control-Allow-Origin: *`:

```bash
curl https://alexandr-palchikov.seomeow.com/api/v1/channel
curl "https://alexandr-palchikov.seomeow.com/api/v1/posts?page=0&size=5"
```

Image paths (`/cdn/...`) are relative to the blog URL. A post page lives at `https://<channel>.seomeow.com/post/<slug>`.

## Quick start

```bash
npm install
npm run build
npm test
```

- Channel feed on your site: [docs/embed.md](docs/embed.md)
- MCP server in Claude Code, Claude Desktop, Cursor: [docs/mcp.md](docs/mcp.md)
- Showcase design system (tokens, components, accessibility rules, in Russian): [docs/design-system.md](docs/design-system.md)
- Your own extension in 15 minutes: [templates/extension/README.md](templates/extension/README.md)

## Extension kinds

- **builtin**: modules of SeoMeow itself (RSS, indexing, sitemap…), described with the same manifest so the catalog lists them next to third-party ones.
- **service**: a developer's external service. Today it reads the public API; later it gets a channel-scoped key and event webhooks (`X-SeoMeow-Signature`, HMAC-SHA256).
- **widget**: a widget on the channel owner's website.

Catalog status is honest: `stable` works, `beta` works with limitations, `planned` is not built yet.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributions are accepted under the DCO (`git commit -s`). Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[Apache-2.0](LICENSE).

## Marketplace site and AI agents

- Marketplace showcase: `npm run site:build`, then `python3 -m http.server 8787` and open http://127.0.0.1:8787/site/
- New extension in one command: `npx create-seomeow-extension <id>`
- Contributor guide with an AI agent (in Russian): [docs/oss/START-HERE.md](docs/oss/START-HERE.md); all extensions with status and docs: [docs/extensions/README.md](docs/extensions/README.md)
- For AI coding agents: [AGENTS.md](AGENTS.md); for web AI chats: [site/llms.txt](site/llms.txt)
