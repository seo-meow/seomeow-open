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

Offline: add `--source fixture` (synthetic fixtures in `test/fixtures`). Settings: `view`,
`show_names`, `min_length`, `hide_links`, `moderation`, `max_per_post` (same keys and defaults as
`registry/extensions/comments/extension.yaml`; a test keeps them in sync). Environment: `.env.example`.

## Privacy

The data model holds the commenter's display name, the text and the date. Usernames, profile
links, avatars and Telegram ids are never read into it, so they cannot reach HTML, JSON or logs.
The owner can hide any comment from the site (it stays in Telegram).

## Tests

```bash
npx vitest run extensions/comments    # from the repository root
```

## Limits of this minimum

The discussion widget page is Telegram's markup, not an API: the latest comments with text (up to
100), media skipped, a name sometimes empty (shown as the "Reader" label), deletions visible on the
next read. The production source is crawl-bot over MTProto (`messages.getReplies`), task C1 in the doc.
