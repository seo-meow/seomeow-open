# comments: Telegram discussion under a SeoMeow post

The `comments` extension as a separate service. For any public SeoMeow blog it reads the posts
through the blog's public API (`@seomeow/sdk`), reads each post's discussion from the channel's
linked discussion group (Telegram's public discussion widget page), and serves it under the post:

- as the official Telegram discussion widget (`view: telegram_widget`, the default), or
- as a server-rendered list in the page HTML with schema.org `Comment` inside `BlogPosting`
  (`view: list`), with the manifest's name, link and moderation settings applied.

No API key. Off by default. Full doc (Russian): [docs/extensions/comments.md](../../docs/extensions/comments.md).

## Run it

Node 20+, from the repository root after `npm install`:

```bash
cd extensions/comments
npm run status                 # off, default settings
npm run enable                 # turn on (settings survive turning off)
npm run cli -- set view list   # list in HTML instead of the widget
npm run demo -- --blog https://alexandr-palchikov.seomeow.com --posts 8
#   out/index.html, out/comments.json, out/jsonld.json
npm run serve -- --port 8797   # http://127.0.0.1:8797/ , /api/comments/<slug>, /embed/<slug>, /health
npm run cli -- hide 205 803    # hide comment 803 of post 205 from the site
npm run disable                # every route answers 404 extension-off, nothing is fetched
```

Offline, no network at all: add `--source fixture`. The blog's public API is then answered from
`test/fixtures/api-*.json` (a made-up blog `demo-channel.seomeow.com`, posts 10, 11, 12) and the
discussions from `test/fixtures/*.html`; `--blog` cannot be combined with it:

```bash
npm run cli -- post 10 --source fixture             # post 10: 5 comments shown, 3 hidden by the rules
npm run demo -- --source fixture --posts 3          # 10 ok, 11 empty, 12 no_discussion
```

The catalog's "See an example" page (`demo/comments/` of the site build) is one real post of
alexandr-palchikov.seomeow.com with its discussion, saved in `demo/alexandr_palchikov/` (commenters cut to
"First L.", no profile links, no photos): `npx tsx --conditions=source src/demo-site.ts snapshot` reads it
again, `npx tsx --conditions=source src/demo-site.ts build out` writes the page offline.

Settings: `view`,
`show_names`, `min_length`, `hide_links`, `moderation`, `max_per_post`, `show_avatars` (same keys and defaults as
`registry/extensions/comments/extension.yaml`; a test keeps them in sync). Environment: `.env.example`.

## Privacy

Two views, two different things on the page. `view: telegram_widget` (the default) is Telegram's own
iframe: Telegram shows full names and avatars there, and the name settings and hidden comments do
not apply to it. `view: list` is this service's HTML: the data model holds the commenter's display name, the text, the date and, by default, their Telegram profile photo (owner's decision of 2026-12-01; `show_avatars: false` turns photos off, anonymous names never show one). The service downloads each photo once from Telegram's CDN, keeps it under the hash of its bytes and serves it at `/avatars/<hash>.<ext>` (set `SEOMEOW_COMMENTS_PUBLIC_URL` when pages are served elsewhere); Telegram's temporary photo links never reach HTML, JSON or JSON-LD. Usernames, profile
links and Telegram ids are never read into it, so they cannot reach HTML, JSON or logs.
The owner can hide any comment from the list (it stays in Telegram); its replies are hidden with it
(`parent_hidden`). A reply to a comment hidden by a rule (too short, spam) stays, as a top-level comment.

## Tests

```bash
npx vitest run extensions/comments    # from the repository root
```

## Limits of this minimum

The discussion widget page is Telegram's markup, not an API: the latest comments with text (up to
100), media skipped, a name sometimes empty (shown as the "Reader" label), deletions visible on the
next read. The production source is crawl-bot over MTProto (`messages.getReplies`), task C1 in the doc.
