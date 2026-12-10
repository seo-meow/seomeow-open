# translate: a SeoMeow blog in other languages

The `translate` extension as a separate service. It reads a SeoMeow blog's posts through the public
API (`GET /api/v1/channel`, `/posts`, `/posts/{slug}` via `@seomeow/sdk`), translates the title, the
description and the text of each post into the chosen languages (cultural adaptation or a close
translation, with a do-not-translate glossary) through a pluggable model provider, and writes static
pages laid out the way the blog would serve them: `/<lang>/post/<slug>` with hreflang to every
version and x-default, canonical to itself, `lang`/`dir`, og:locale, JSON-LD `BlogPosting` with
`translationOfWork`, a "translated automatically" notice with a link to the original, plus a sitemap
and llms.txt per language and the hreflang lines the original pages need.

Off by default. No key needed to try it (demo mode). Full doc (Russian):
[docs/extensions/translate.md](../../docs/extensions/translate.md).

## Run it

Node 20+, from the repository root after `npm install`:

```bash
cd extensions/translate
npm run demo -- --source fixture       # the whole flow offline with no key (made-up blog, demo translation)
npm run serve -- --demo                # http://127.0.0.1:8790/

npm run enable                         # off by default
npm run cli -- set languages en,de
npm run cli -- set source_language ru  # or auto: a guess from the script of recent posts
npm run cli -- set glossary "SeoMeow,Claude"
npm run estimate -- --blog <channel>.seomeow.com --limit 20   # characters a translation takes; no model call
npm run translate -- --blog <channel>.seomeow.com --limit 3   # or --slug <slug> (repeat), --force
npm run serve                          # http://127.0.0.1:8790/en/post/<slug>
npm run sync -- --blog <channel>.seomeow.com   # what the settings ask for; the archive only with --confirm
npm run build                          # pages from stored translations, no model call
npm run disable                        # pages removed, nothing fetched or translated; settings and translations kept
```

Settings: `languages`, `source_language`, `mode`, `glossary`, `auto_translate_new`, `translate_history`,
checked against the schema in `registry/extensions/translate/extension.yaml` itself. Exit codes: 0 ok,
1 error, 2 configuration, 3 the extension is off, 4 the archive needs `--confirm`.

## Model providers

| Provider | Environment | Notes |
|---|---|---|
| `mock` | no key | `[en demo] ...`, pages get a banner and noindex and stay out of sitemaps |
| `openai` | `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `SEOMEOW_TRANSLATE_MODEL` | any OpenAI-compatible Chat Completions endpoint; a local server on 127.0.0.1 needs no key |
| `anthropic` | `ANTHROPIC_API_KEY` (+ `npm install @anthropic-ai/sdk` here) | official SDK, `claude-opus-5-5` by default, server-side fallback on a refusal |

Run on 01.12.2026 against the live blog `alexandr-palchikov.seomeow.com` with a local Gemma 3 12B in
LM Studio (`OPENAI_BASE_URL=http://127.0.0.1:1234/v1 SEOMEOW_TRANSLATE_MODEL=gemma-3-12b`): 3 posts into
en and de. The OpenAI and Anthropic cloud paths are covered by tests against stubs, not run with a real key.

How a post goes to the model: only the `text` of `Text` leaves (code, URLs, mentions, hashtags, images
and link targets never leave the tree), glossary terms swapped for `[[T0]]` tokens and restored as
written, a JSON array in and only a JSON array of the same length accepted back. A model that merges
fragments gets the batch split in halves until the counts match. Spending guards: `estimate`, a
per-run character limit (`SEOMEOW_TRANSLATE_MAX_CHARS`), thin posts skipped, the archive only after
`--confirm`, an unchanged post never sent again (a hash of text, mode and glossary).

## Tests

```bash
npx vitest run extensions/translate    # from the repository root, no network, no key
```

## Limits of this minimum

The pages live in `out/site/`: they open locally or can be published on the owner's site. The SeoMeow
blog itself has no `/<lang>/` addresses yet; that needs translation storage in the backend and a
route in the blog (private repositories, the team's next step). Polling, not webhooks. Tags,
links between translated posts, number checks and deleted posts are contributor tasks in the doc.
