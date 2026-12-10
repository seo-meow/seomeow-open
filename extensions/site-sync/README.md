# site-sync: every post of a SeoMeow channel as a page of your own site

The `site-sync` extension as a separate service. It polls a SeoMeow blog's public API
(`GET /api/v1/posts`, `GET /api/v1/posts/{slug}` through `@seomeow/sdk`) for new and edited posts and
delivers each full post (title, HTML, text, content tree, tags, dates, image) to the owner's site as
an HMAC-signed `post.changed` webhook: retries, an idempotency key, a delivery log, an SSRF guard.
Ready receivers verify the signature and save the post: Node (no dependencies), Express, Next.js and
a WordPress plugin. A domain ownership check (DNS TXT or meta tag) and the canonical / redirect plan
come with it.

No API key. Off by default. Full doc (Russian): [docs/extensions/site-sync.md](../../docs/extensions/site-sync.md).

## Run it

Node 20+, from the repository root after `npm install`:

```bash
cd extensions/site-sync
npm run status                       # off, default settings, no secret
npm run enable                       # on; creates the signing secret (kept while off)
npm run demo -- --posts 5            # the whole flow on a live blog with a local receiver
npm run demo -- --source fixture     # the same offline (made-up blog demo-site.seomeow.com)
#   out/demo-report.json, payload-sample.json, deliveries.jsonl, receiver.log, indexing-plan.json, site/blog/

npm run cli -- set webhook_url https://example.com/api/seomeow
npm run cli -- secret --show         # put the same value into the receiver's SEOMEOW_SITE_SYNC_SECRET
npm run sync -- --limit 10           # one pass; --full also sends `unpublished` for posts gone from the blog
npm run watch -- --interval 300      # poll forever
npm run cli -- deliveries            # the delivery log
npm run cli -- set site_url https://example.com
npm run cli -- verify token          # DNS TXT at _seomeow-verify.<host> or <meta name="seomeow-site-verification">
npm run cli -- verify check --method meta_tag
npm run cli -- plan                  # what the blog would do per post under canonical_to_site / redirect_to_site
npm run disable                      # nothing is fetched or sent; settings, secret and cursor stay
```

Settings: `site_url`, `webhook_url`, `post_url_pattern`, `delivery`, `publish_mode`,
`seomeow_indexing`, `ownership_verification` (same keys and defaults as
`registry/extensions/site-sync/extension.yaml`; a test keeps them in sync). Environment: `.env.example`.

## Receivers

| Site | File | Webhook address |
|---|---|---|
| Any Node server | `receivers/node/receiver.mjs` (one file, no dependencies) | `https://<site>/seomeow` |
| Express | `receivers/express/server.mjs` | `https://<site>/api/seomeow` |
| Next.js (App Router) | `receivers/nextjs/app/api/seomeow/route.ts` + `app/blog/[slug]/page.tsx` | `https://<site>/api/seomeow` |
| WordPress | `receivers/wordpress/seomeow-site-sync/` (plugin; secret in `wp-config.php`) | `https://<site>/wp-json/seomeow/v1/webhook` |

Each one checks `X-SeoMeow-Signature` (`t=<unix>,v1=<hex>`, HMAC-SHA256 over `"<t>.<raw body>"`,
300 seconds window), drops an event id it already has and answers `{"url": "<page address>"}`.
A slug becomes a file name on the site, so every receiver answers 400 unless it matches
`^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$` with no `..` (no `.`, `..` or paths), and the service never
sends any other slug, even when the blog's API returns one. All four were run live: Node, Next.js 15
(`next build && next start`), Express 5 (`SITE_URL` sets the returned page address) and WordPress 6.

## Tests

```bash
npx vitest run extensions/site-sync    # from the repository root, no network
npm run test:wordpress                 # from here: a real WordPress 6 + MariaDB in Docker
                                       # (a checkout outside $HOME copies the plugin to ~/.cache first,
                                       #  since colima and Docker Desktop mount only $HOME)
```

## Limits of this minimum

The developer of the site runs this service; SeoMeow itself does not send webhooks yet, and the
SeoMeow blog does not apply canonical or 301 to the owner's site (the service computes the plan
only). Polling, not push: a new post arrives within one interval. One channel and one site per
state file. Those are the next steps in the doc ("Статус по частям", "Задачи для контрибьюторов").
