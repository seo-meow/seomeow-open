# avatar: talk to a SeoMeow channel's posts

The `avatar` extension as a separate service. It saves a channel's posts through the public API
(`GET /api/v1/channel`, `/posts`, `/posts/{slug}` via `@seomeow/sdk`), leaves out ads (`moderation`
ADS and USER_ADS) and posts hidden by moderation, and then, on the owner's computer:

- `ask "<question>"` - finds the best-matching posts with a local BM25 search (any of the words, no
  key) and answers only from them, with links. A model phrases the answer when a key is set
  (any OpenAI-compatible endpoint, a local model, or Claude); the answer is shown only if every
  source is one of the posts found, every quote is verbatim and the text holds no links. Without a
  key, or when a check fails, you get the most relevant posts with their best sentence. When no post
  matches, it says so and calls no model.
- `report` - a self-analysis computed by code: the author's tags and recurring words, tone counters
  (length, questions, "ты"/"вы", English words), posts by month, themes that rose or went quiet,
  what resonates (with `--views telegram`: views from the channel's public `t.me/s` preview,
  compared with posts of the same month) and post ideas with their source posts
  (`--with-model`: a model phrases ideas, ideas naming unknown posts are dropped). Writes
  `report.html`, `report.md`, `report.json`.
- `serve` - a private chat page on `http://127.0.0.1:8790` (this computer only).

The same search and report are MCP tools (`avatar_find_posts`, `avatar_channel_report`) in
`packages/mcp`, on with `SEOMEOW_MCP_AVATAR=1`: the author's own AI chat writes the answers, no key
on the SeoMeow side. Off by default. No key needed. Full doc (Russian):
[docs/extensions/avatar.md](../../docs/extensions/avatar.md).

## Run it

The repository is public; until PR #1 is merged the service lives on the `feat/phase-0` branch:
`git clone https://github.com/seo-meow/seomeow-open && cd seomeow-open && git checkout feat/phase-0`.
Node 20.19+ (on Apple Silicon, an arm64 Node), from the repository root after `npm install`:

```bash
cd extensions/avatar
npm run demo                                   # the whole flow offline with no key (made-up blog)

npm run enable                                 # off by default
npm run index -- --blog <channel>.seomeow.com  # save the posts (.data/<channel>/corpus.json, mode 0600)
                                               # and remember the blog: the commands below use it
npm run ask -- "how do I promote a blog"       # the best posts with links; with a key, an answer in words
npm run report -- --views telegram             # -> out/<channel>/report.html, .md, .json
npm run serve                                  # http://127.0.0.1:8790
npm run cli -- set persona_strictness assistant   # as the author (default) or as an assistant
npm run disable                                # nothing fetched, answered or built; settings and posts kept
```

A model (optional): `OPENAI_API_KEY` (or `OPENAI_BASE_URL` for any compatible endpoint, a local
LM Studio / Ollama on 127.0.0.1 needs no key; set `SEOMEOW_AVATAR_MODEL` for anything but
api.openai.com) or `ANTHROPIC_API_KEY` (`npm install @anthropic-ai/sdk` here once). The question
and the text of the posts found (up to 8 x 3000 characters) go to that provider. See `.env.example`.

Settings and keys: the environment, or `.env` in this folder (copy `.env.example`; the command line
reads it, the real environment wins, `.env` is git-ignored; `npm run status` lists the names it took
from it, never the values).

Which blog: `index --blog X` saves X in `.data/state.json` and every later command uses it;
`--blog` on another command applies to that command only; `SEOMEOW_AVATAR_BLOG` counts only while
no blog is saved. There is no default blog: before the first `index --blog`, `ask`, `report` and
`serve` stop with exit 2 and fetch nothing. Reports are written with mode 0600, like the posts.

Exit codes: 0 ok, 1 error, 2 configuration or usage, 3 the extension is off, 4 a value this version
does not build (`visibility public_on_blog`).

## Tests

```bash
npx vitest run extensions/avatar packages/mcp   # from the repository root; no network, no model
```

The made-up blog, its Telegram preview and a scripted model are in `src/fixtures.ts`.

## Limits (beta)

- Search by words, not meaning: synonyms and paraphrases are missed; the crude stem sometimes joins
  unrelated words ("станция" meets "станцевал"; a question about nuclear power can bring a post
  about "установить контакт"). Next: an evaluation set and optional embeddings (contributor tasks 1-2).
- Recurring words in the report are rough for reflective channels; the author's tags are the
  stronger signal. Next: phrases and a real stemmer (task 3).
- Views come from Telegram's public preview (its markup, not an API; public channels only).
- No screen in the SeoMeow dashboard, no SeoMeow-paid model, no blog views: team tasks V1-V6.
