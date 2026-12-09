# book: a book from a SeoMeow channel's posts

The `book` extension as a separate service. It selects a channel's posts through the public API
(`GET /api/v1/channel`, `/posts`, `/posts/by-tag/{tag}`, `/posts/search`, `/posts/{slug}` via
`@seomeow/sdk`) by period, tags or all, leaves out ads (`moderation` ADS and USER_ADS) and posts
hidden by moderation, orders them into chapters (by month, by tags, or a model's plan), optionally
edits them through a pluggable model provider, and writes:

- `book.epub` - EPUB 3 with a cover, a title page, a `nav` table of contents (chapters and posts),
  images inside the file and an "about this book" page; checked after every build, and with
  EPUBCheck when `SEOMEOW_BOOK_EPUBCHECK` points at the jar
- `book.html` / `book.pdf` - A5 pages with page numbers
- `book-print.html` / `book-print.pdf` - the same on 154 x 216 mm (A5 with 3 mm bleed)
- `cover.svg` / `cover.png` - the cover from the channel's title and avatar
- `report.json` - what was selected and left out, the chapter plan, the edits, the files

PDFs and the PNG cover need a headless Chromium (found on PATH, Google Chrome or Playwright's shell,
or `SEOMEOW_BOOK_CHROME`); without one you get the HTML and an SVG cover. Off by default. No key
needed. Full doc (Russian): [docs/extensions/book.md](../../docs/extensions/book.md).

## Run it

The repository is public; until PR #1 is merged the service lives on the `feat/phase-0` branch:
`git clone https://github.com/seo-meow/seomeow-open && cd seomeow-open && git checkout feat/phase-0`.
Node 20+, from the repository root after `npm install`:

```bash
cd extensions/book
npm run demo                           # the whole flow offline with no key (made-up blog) -> out/demo/

npm run enable                         # off by default
npm run cli -- set scope.from 2026-01-01   # creation date, inclusive, UTC; also scope.to
npm run cli -- set scope.tags mysli        # or tags (slugs): at least one of them
npm run cli -- set structure chronological # chapters by month; thematic (default): by topic
npm run cli -- set formats epub,pdf,print_pdf
npm run estimate -- --blog <channel>.seomeow.com   # posts, characters, pages, what is left out; no model, no files
npm run build -- --blog <channel>.seomeow.com      # -> out/<channel>/
npm run disable                        # nothing fetched or built; settings and built books kept
```

Build flags: `--title`, `--author`, `--cover-file <jpg|png>` (with `cover: upload`), `--no-images`,
`--max-posts N` (default 400), `--max-pages N` (default 60 listing pages of 50), `--out <dir>`, `--confirm`
(editing with a real model). Exit codes: 0 ok, 1 error,
2 configuration, 3 the extension is off, 4 editing needs `--confirm`.

Limits are never silent: when more posts match than `--max-posts`, the book keeps the earliest ones
and `estimate` and `build` end with `warning: the book holds the first N of M matching posts ...`
(also `matched`, `truncated`, `warnings` in `report.json` and a line on the book's about page); when
the listing stops at `--max-pages`, a second warning says so. Narrow the period or tags.

A build writes into a sibling work folder and replaces the previous book only when it has finished;
`--cover-file` is read before anything else, so it may live in the previous build's folder.

## Story mode

`npm run build -- --blog <channel> --plan story --confirm` (or `set structure story`): the model sees
titles, dates, tags and the first 360 characters of each post, never the full texts, and answers with an
arc of 5-9 chapters - setup (the sharpest post opens the book), rising, turn, resolution - with catchy
titles and a bridge of at most two sentences before each chapter. The plan is checked (stage order,
bridges of 1-2 sentences, no number the chosen posts lack, each post at most once) and retried once;
a second failure stops the build. In the book a bridge is marked "От редактора" / "Editor's note"
and the contents go to the end, so the book opens on the hook. The plan is saved to `story-plan.json`
and rebuilds without a model: `--story-plan <file>`. Flags: `--story-posts MIN-MAX` (default 12-60),
`--voice-file <txt>` (style rules for titles and bridges), `--exclude-words <txt>` (one word per line:
posts with any of them stay out of the book and away from the model; keep the file outside the repo).

`set editing typos`: the model fixes typos only and removes obscene words; every edit is checked word
by word (`typoOnly`) and an overreaching fragment goes back to the original; obscene words left after
the model are cut locally. With OpenRouter the cost of each call goes to `report.json` (`model_usage`)
and `SEOMEOW_BOOK_MAX_USD` stops the calls at a limit. Example built on 08.12.2026 from the live blog
`alexandr-palchikov.seomeow.com`: `site/demos/book/alex/` (31 of 122 posts, 6 chapters, 67 A5 pages).

## Model providers (optional)

| Provider | Environment | Notes |
|---|---|---|
| `mock` | no key | editing only squeezes extra spaces (marked as a demo in the book), chapters by tags |
| `openai` | `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `SEOMEOW_BOOK_MODEL` | any OpenAI-compatible Chat Completions endpoint; a local server on 127.0.0.1 needs no key |
| `anthropic` | `ANTHROPIC_API_KEY` (+ `npm install @anthropic-ai/sdk` here) | official SDK, `claude-opus-5-5` by default |

Only the text of `Text` nodes goes to the model, as a JSON array; only an array of the same length is
accepted, with the same numbers, no new addresses and a length within the mode, otherwise the
original stays. These checks do not catch style: the model tries to keep the author's voice, but
reread the edits (a local 12B model dropped colloquial words and once changed a verb's tense). The
topic plan sends titles, tags and dates only. Editing with a real model needs
`--confirm` and stops at `SEOMEOW_BOOK_MAX_CHARS` characters per run.

Run on 01.12.2026 against the live blog `alexandr-palchikov.seomeow.com`: the whole archive (122
posts, 9 chapters, 38 images) with no key - EPUBCheck 5.4.0 reports no errors or warnings, the A5 PDF
has 213 pages; 11 posts edited with a local Gemma 3 12B in LM Studio
(`OPENAI_BASE_URL=http://127.0.0.1:1234/v1 SEOMEOW_BOOK_MODEL=google/gemma-3-12b`). The OpenAI and
Anthropic cloud paths are covered by tests against stubs, not run with a real key. The book has not
been opened in Apple Books or Calibre yet (contributor task 1 in the doc).

## Tests

```bash
npx vitest run extensions/book    # from the repository root, no network, no key; the PDF test runs when Chromium is found
SEOMEOW_BOOK_EPUBCHECK=/path/to/epubcheck.jar npx vitest run extensions/book   # plus EPUBCheck
```

## Limits of this minimum

The files stay with whoever runs the service: the SeoMeow dashboard has no build button or file
storage yet (backend and blogs, the team's next step). Forwarded posts are not left out: the public
API has no forward mark (backend task B1). The print PDF has bleed but no crop marks (Chromium draws
none). Periods are in UTC.
