# custom-domain: a SeoMeow blog on the owner's domain (working minimum)

The `custom-domain` extension as a separate open service. It talks to SeoMeow only through public
surfaces (DNS, the blog's HTTPS edge, `GET /api/v1/channel`) and changes nothing in SeoMeow's private
repositories. Off by default. No third-party key is needed.

What it does today, and what was run on 2026-12-01:

| Part | What it does | How it was checked |
|---|---|---|
| Domain setting | `domain` (the manifest setting): a plain host name, IDNA, never `*.seomeow.com`, one domain per channel | unit tests |
| DNS check | `blog.example.com CNAME <channel>.seomeow.com` passes (the target names the channel); a CNAME to another blog fails; for a root domain A/AAAA equal to the blog's addresses **plus** `_seomeow-verify.<domain> TXT "seomeow-domain-verification=<code>"`; Cloudflare's orange cloud is recognised | unit tests, a local DNS zone over UDP through `node:dns`, the real DNS (no record -> clear "what to add") |
| HTTPS probe | connects to the blog's own addresses with the domain as SNI and Host, reads the certificate and `/api/v1/channel` | real SeoMeow edge: `TRAEFIK DEFAULT CERT` (honest: the edge is not set up yet); a real Caddy: `ok` |
| Ask endpoint | `GET /ask?domain=` 200 only for a live domain (enabled, DNS passed after the last enable): Caddy's on-demand TLS issues a certificate only then | a real Caddy 2.10 in Docker: certificate for the verified domain, none for another |
| Edge configs | Caddy (on-demand TLS + ask), Traefik (dynamic config for the HTTP provider), nginx (map + certbot) | Caddy and Traefik run in Docker in front of the live blog; nginx only generated and unit-tested |
| Proxy | serves the blog on the domain: Host -> `<channel>.seomeow.com`, `X-Forwarded-Host`, Location rewrite, HSTS without `includeSubDomains`, `/dashboard` -> subdomain, 421 for unknown hosts | live blog through the local proxy; unit tests on an offline blog |
| Lifecycle | off by default; off takes the domain off the edge at once and keeps domain, code, history; on again needs a fresh DNS check; a failing re-check makes a live domain `lost`; `reset` deletes | unit tests, the demo, both Docker runs |

## Run it

From the repository root: `npm ci`. Then, from `extensions/custom-domain`:

```bash
npm run demo                       # the whole flow against the live blog, saved to out/
npm run demo -- --source fixture   # the same with a made-up blog on 127.0.0.1, no network
npm test                           # 42 tests (vitest from the repository root)
sh edge/caddy-e2e.sh               # Caddy with on-demand TLS in Docker in front of the live blog
sh edge/traefik-e2e.sh             # the generated Traefik config in Docker, from the HTTP provider
```

Your own domain, step by step (state in `.data/state.json`):

```bash
export SEOMEOW_CUSTOM_DOMAIN_BLOG=https://<channel>.seomeow.com
npm run enable
npm run cli -- set domain blog.example.com      # prints the CNAME (and the TXT for a root domain)
# add the record at your DNS provider (Cloudflare: "DNS only"), wait a few minutes
npm run check                                    # DNS, then the HTTPS probe through SeoMeow's edge
npm run edge -- caddy --out Caddyfile            # or nginx / traefik: the edge config for live domains
npm run serve -- --proxy-port 8088               # ask endpoint on :8797, the proxy on :8088
npm run disable                                  # off: gone from the edge, settings kept
```

What you will see today with a real domain: the DNS check passes as soon as the CNAME is there, and the
probe says `edge_default_cert`: SeoMeow's edge does not yet serve custom domains. That last step is the
team's (see below). With your own Caddy/Traefik/nginx in front (the generated config), the blog opens on
your domain now.

## How it fits together

```
owner's DNS:  blog.example.com  CNAME  my-shop.seomeow.com
                    |
          +---------v----------+   GET /ask?domain=   +-----------------------+
reader -->| edge (Caddy/Traefik)|-------------------->| custom-domain service  |
          |  TLS for verified   |   /edge/traefik     |  state: domain, code,  |
          |  domains only       |<--------------------|  checks, history       |
          +---------+----------+                      +-----------+-----------+
                    | Host: my-shop.seomeow.com                   | DNS check, HTTPS probe
                    | X-Forwarded-Host: blog.example.com          v
          +---------v----------+                       owner's DNS, the edge
          | SeoMeow blog + API  |   (no change: it already finds the channel by Host)
          +--------------------+
```

Files: `src/domain.ts` (names), `src/dns.ts` (the check), `src/probe.ts` (HTTPS), `src/state.ts`
(installations), `src/service.ts` (the flow), `src/edge.ts` (configs), `src/server.ts` (ask endpoint),
`src/proxy.ts` (proxy), `src/dnsstub.ts` (a local DNS zone for tests), `src/cli.ts`, `edge/*.sh`
(Docker runs).

## Known limits of this minimum

- **Canonical stays on the subdomain.** The blog builds absolute URLs from the Host it receives, and the
  edge sends `<channel>.seomeow.com`, so canonical, sitemap and JSON-LD still name the subdomain. That is
  SEO-safe (no duplicate), but the domain is not the main address yet. Next step: the blog trusts
  `X-SeoMeow-Custom-Domain` from the edge for absolute URLs, and the subdomain answers 301 to the domain
  (private repository `blogs`, behind a flag).
- **Images** are absolute `https://<channel>.seomeow.com/cdn/...` URLs: they load, from the subdomain.
- **Traefik** has no response-header rewrite, so a redirect from the blog with an absolute subdomain
  URL is not turned into the domain there (Caddy, nginx and the proxy do it). The blog itself redirects
  only non-canonical hosts, which the edge never sends.
- **The state is a JSON file.** One process writes it; the backend table (`extension_installation`) is
  the place for it in the product.
- **Not checked live:** a real Let's Encrypt certificate (only Caddy's internal CA), nginx, a real
  domain with a real CNAME (the positive DNS path ran on a local zone).
