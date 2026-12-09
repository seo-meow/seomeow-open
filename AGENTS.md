# AGENTS.md: how an AI agent works in seomeow-open

> **What:** rules and commands for Claude Code, Codex, Cursor and other AI agents working in this repository.
> **Main points:**
> - This is the open part of SeoMeow: extension catalog, SDK, MCP server, embed widget, extension template, marketplace site. The SeoMeow core is private and is not here.
> - Extensions run on the developer's side and use the public API. Never add code that expects to run inside SeoMeow.
> - Before you say "done": `npm run typecheck && npm run registry:validate && npm test` must pass, and `registry/index.json` must be rebuilt if a manifest changed.
> - Start here: [docs/oss/START-HERE.md](docs/oss/START-HERE.md) (Russian: clone, MCP, create-seomeow-extension, rules, review, verified badge, community). All 19 extensions with status, code location and docs: [docs/extensions/README.md](docs/extensions/README.md).

## Start here

| Read | When |
|---|---|
| [docs/oss/START-HERE.md](docs/oss/START-HERE.md) | first task in this repository: setup, MCP for Claude Code / Cursor / Codex, what an outside contributor can and cannot change, rules, PR and review |
| [docs/extensions/README.md](docs/extensions/README.md) | picking an extension or a task: status, what works today, where the code lives, link to `docs/extensions/<id>.md` and its "Задачи для контрибьюторов" |
| `docs/extensions/<id>.md` | working on one extension: architecture, manifest, lifecycle, local testing, security, tasks with acceptance criteria |

## Commands

| Command | What it does |
|---|---|
| `npm install` | install all workspaces (Node 20.19+) |
| `npm run build` | build sdk, embed, mcp, create-extension |
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | vitest for all packages, registry, site; then the template's own node tests |
| `npm run registry:validate` | check every `registry/extensions/*/extension.yaml` against the schema |
| `npm run registry:build` | regenerate `registry/index.json` (commit it; CI fails on a stale index) |
| `npm run site:build` | rebuild the index and the marketplace into `site/dist` |
| `python3 -m http.server 8787` | serve the repo root; the marketplace is at http://127.0.0.1:8787/site/ |

## Structure

| Path | What |
|---|---|
| `registry/schema/extension.schema.json` | manifest schema (source of truth; `packages/sdk/src/manifest.ts` mirrors it, a test keeps them in sync) |
| `registry/extensions/<id>/extension.yaml` | one manifest per extension; folder name = `id` |
| `packages/sdk` | typed public API client, manifest types, webhook signature check |
| `packages/mcp` | MCP server (stdio): read channels, browse the catalog, validate manifests, scaffold extensions |
| `packages/embed` | `<seomeow-feed>` widget (keep it under 15 KB gzip) |
| `packages/create-extension` | `npx create-seomeow-extension <id>` |
| `templates/extension` | extension template: manifest + Node webhook service |
| `templates/block-starter` | blog-block starter, no dependencies: `npm run dev` = `seomeow dev` (real public blog + blocks in sandboxed frames from another origin, hot reload, `--fixtures` offline), Cloudflare Worker + Vercel function, StackBlitz-ready; links in `site/src/quickstart.ts` (`STARTER_REF` is the only place with the branch) |
| `site/` | marketplace showcase (plain TS + CSS, esbuild); icons in `site/assets/icons`, previews in `site/assets/media`; repository docs listed in `site/src/docs.ts` are built into `site/dist/docs/<slug>.html` |
| `workers/fake-door` | fake-door receiver: Cloudflare Worker + D1 for the anonymous button presses and join requests the marketplace sends (`site/src/fakedoor.ts`); not deployed, steps in its README |
| `docs/` | embed and MCP docs; `docs/oss/START-HERE.md` = contributor guide; `docs/extensions/README.md` = index of all extensions; `docs/extensions/<id>.md` = one doc per catalog extension; `docs/design-system.md` = design tokens and UI rules (values in `site/tokens.css`) |

## Adding an extension (the usual task)

1. `npx create-seomeow-extension <id>` (or the MCP tool `scaffold_extension`) creates the project outside this repo.
2. In this repo, add `registry/extensions/<id>/extension.yaml`. Optional: a 24px line icon at `site/assets/icons/<id>.svg` (rules in `site/assets/icons/README.md`) and a 16:9 preview at `site/assets/media/<id>.svg`, referenced by `icon:` and `media:`. Optional `examples:` (the "See an example" button on the extension page): `{title: {ru, en}, url, note?: {ru, en}}`, `url` an https address you checked answers with what the extension makes, or a marketplace demo path `demo/<id>/...` that `npm run site:build` ships (`site/scripts/demos.ts`, samples in `site/demos/<id>/`; pages made from saved public data by running the extension itself in `site/demo-pages/<id>.ts`, data with date and source in `site/demo-pages/data/<id>/`, shell and rules in `site/demo-pages/kit.ts`). No made-up addresses; no live example, no field. `rank:` (1-999, smaller is higher) sets the place in the marketplace list: live (`stable`) extensions are shown first under "Already working on your blog", the rest under "Ready to connect", each by rank; every extension appears once. A new extension gets a rank from the maintainers in its PR.
3. `npm run registry:validate && npm run registry:build`, then `npm test`.
4. Open the site and check the card and the extension page.
5. Commit with `git commit -s` (DCO; CI rejects commits without `Signed-off-by`).

## Rules

- Honest status: `planned` until it works, `beta` while known limits exist. Do not invent install counts, prices or dates.
- Every change in an extension's behaviour raises its `version` (semver: patch for a fix, minor for a new or changed feature, major for a breaking change) and adds a `changelog` entry on top: `version` equal to the new `version`, `date`, `by` (real GitHub logins of the people who made it), `pr` (the pull request) and short `changes` in `ru` and `en`, neutral, for the channel author. Write history only from facts (commits, merged PRs, tags); `registry/test/registry.test.ts` checks that every extension with code has a version, a non-empty history, newest first.
- Who is credited (`contributors` and changelog `by`, shown with GitHub avatars; decision 2026-12-01): anyone, team or outside developer, with real commits in the seo-meow repositories that belong to that extension (this repository and the extension's service, for example seo-meow/rss, seo-meow/indexnow), most commits first. Not credited: authors of third-party open source projects that code was taken from or a template is based on, commits inherited from such a project before its import into seo-meow (in doubt, leave the person out), and bots (dependabot, github-actions and the like). Every such login is listed in `registry/contributors.json` with its source (repo, commits, date checked; an outside developer also names the extensions those commits count for); `registry/test/registry.test.ts` checks every login against it.
- No emoji anywhere in this repository (code, docs, manifests, commit messages): `npm run check:emoji`, also in CI.
- This repository is public. Do not describe how the private core is protected (how internal APIs are secured, network layout, server IPs, internal hostnames, secrets handling on servers) and never commit real tokens, customer data or personal contacts. Say "the core's internal API is not exposed" and stop there.
- Every catalog extension has `docs/extensions/<id>.md` (Russian, summary block, Mermaid diagram, the sections `site/test/platform.test.ts` lists) and a row in `docs/extensions/README.md`; a new doc is also listed in `site/src/docs.ts`.
- Ask only for the scopes you need. `events` require the `webhooks` scope.
- Brand in this repo: SeoMeow only.
- Every value from a manifest that reaches HTML is escaped (`esc()` in `site/src/catalog.ts`).
- No trackers, no cookies, no external scripts in `site/` and `packages/embed`.
- UI: colours, sizes and motion only from `site/tokens.css` (rules in `docs/design-system.md`); `site/test/design.test.ts` checks contrast, raw colours, reduced motion and accessible names. Russian UI copy says "ты"; manifest texts (`description`, settings titles) address nobody, because the dashboard says "вы" (a registry test checks it).
- Site links to docs go to the built pages (`docHref()` in `site/src/docs.ts`), never to `github.com/.../blob/main`: the docs are part of the built site. The repository is public; links to GitHub appear only with `SITE_SHOW_GITHUB_LINKS=1` (the release reads it from the repository variable); `site/test/platform.test.ts` checks every internal link of the built site.
- Keep diffs small; new behaviour comes with a test.
- Secrets never go into the repo; `.env` is ignored.
- Releases: a tag `vX.Y.Z` on `main` publishes the npm packages and the showcase image (`RELEASE.md`). Never publish or push images by hand; the only exception is the one-time npm name bootstrap the owner runs (`scripts/release/bootstrap-first-publish.mjs`, RELEASE.md).

## Public API in one line

`GET https://<channel>.seomeow.com/api/v1/{channel,posts,posts/{slug},tags,search}`: no key, CORS `*`. Subdomain = Telegram username in lowercase, `_` → `-`.
