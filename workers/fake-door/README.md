# Fake-door receiver

> **What:** a small Cloudflare Worker with a D1 table that counts presses of the marketplace buttons and requests to join the closed SeoMeow OSS group.
> **Main points:**
> - The site sends one anonymous event per press to `<SITE_FEEDBACK_API_BASE>/events` with `navigator.sendBeacon` (`site/src/fakedoor.ts`). No address in the build: nothing is sent, buttons and the popup work the same.
> - Stored: button id, extension id, page kind, language, referrer host, utm_*, server time, the optional text from the popup (500 characters). Not stored: IP, user agent, cookies, visitor or session ids.
> - `GET /report` behind `Authorization: Bearer <REPORT_TOKEN>`; `npm run fakedoor:report` prints it.
> - Not deployed. Deploy only after the owner says yes: steps below.

## What it counts

| Event | When |
|---|---|
| `click` | any press of a `[data-track]` button (`TRACKED_BUTTONS` in `site/src/fakedoor.ts`), and a visit to `#/ext/<id>?open=setup` |
| `popup_open` | the request popup opened (buttons of extensions that are not stable, «Подключить канал», «Создать расширение», «Сделать своё», «Запустить у себя») |
| `join_click` | «Подать заявку в группу» pressed: the conversion; carries the typed text |
| `continue` | «Продолжить без заявки»: the button then does its usual job |
| `popup_close` | closed with the cross, Esc or the backdrop; carries the typed text if any |

Demo pages (`/demo/*`) load `fd-demo.js` and send `click` with `button: "demo-cta"` for links back to the marketplace or to seomeow.com; the marketplace then shows the popup when it opens `?open=setup` (`demo-setup`).

## Endpoints

| Path | What |
|---|---|
| `POST /events` | text/plain JSON body up to 4 KB; only from `ALLOWED_ORIGINS` (CORS for those origins only); fields checked and cut; 60 events per minute per visitor, counted in the isolate's memory under a daily-salted hash of the IP, never written anywhere; answers 204 |
| `GET /report?days=30` | JSON summary: totals, presses per button and extension, popups, requests to join, continues, the funnel per extension, the last 200 texts, referrers, utm |

## Run locally (no network, no account)

```bash
npm test                                   # workers/fake-door/test: validation, CORS, rate limit, report on node:sqlite with schema.sql
npx wrangler dev --config workers/fake-door/wrangler.toml --local --port 8788 \
  --var ALLOWED_ORIGINS:http://127.0.0.1:8787 --var REPORT_TOKEN:dev   # optional, needs wrangler
npx wrangler d1 execute seomeow-fake-door --local --file workers/fake-door/schema.sql --config workers/fake-door/wrangler.toml
```

With wrangler dev running, build the site against it and open it:

```bash
SITE_FEEDBACK_API_BASE=http://127.0.0.1:8788 npm run site:build
python3 -m http.server 8787   # the marketplace at http://127.0.0.1:8787/site/
```

## Deploy (only after the owner's yes)

Needs from the owner: a Cloudflare account with Workers and D1, the host the site's `SITE_FEEDBACK_API_BASE` points to (or a new one for this Worker), and a decision on that address.

1. `npx wrangler login`
2. `npx wrangler d1 create seomeow-fake-door`, put the printed `database_id` into `wrangler.toml` (keep it out of git: copy the file or use `--env`).
3. `npx wrangler d1 execute seomeow-fake-door --remote --file workers/fake-door/schema.sql`
4. `npx wrangler secret put REPORT_TOKEN --config workers/fake-door/wrangler.toml` (a long random string; keep it in the Keychain).
5. In `wrangler.toml`, uncomment `routes` with the API host: the Worker answers `/events` and `/report` there, the rest of the host stays as it is. `ALLOWED_ORIGINS` = the marketplace address.
6. `npx wrangler deploy --config workers/fake-door/wrangler.toml`
7. Build the site with `SITE_FEEDBACK_API_BASE=https://<that host>` (the release reads it from the repository variable) and publish as usual (`RELEASE.md`).

If `SITE_FEEDBACK_API_BASE` stays unset, the feedback form keeps saying "sending opens after launch". Setting it turns on both the form (`/api/v1/extensions/<id>/feedback`) and these events (`/events`), so the host must answer both.

## Report

```bash
FAKE_DOOR_URL=https://<host> FAKE_DOOR_REPORT_TOKEN=<token> npm run fakedoor:report -- --days 14
FAKE_DOOR_URL=https://<host> FAKE_DOOR_REPORT_TOKEN=<token> npm run fakedoor:report -- --json
```

Read it as demand: presses per extension, how many of the popups turned into a request to join, what people wrote they want to do. Requests to join are also visible to the group admin in Telegram.
