# audio2text: voice messages and videos of a SeoMeow blog as text

The `audio2text` extension as a separate service. It finds the posts of a SeoMeow blog that hold a
voice message, round video, audio or video through public surfaces only (`/api/v1/posts`,
`/posts/{slug}/resources` via `@seomeow/sdk`, then a one-byte range request to the blog CDN's
`/cdn/m/<message number>`), downloads each recording with a size limit, reads its length and shape
from the container, transcribes it once with a pluggable speech engine and writes what the blog would
show under the post: a `<details>` transcript block (HTML), schema.org JSON-LD (`AudioObject` /
`VideoObject` with `transcript`) and the resource JSON the public API could return.

Off by default. No key or engine needed to try it (demo mode). Full doc (Russian):
[docs/extensions/audio2text.md](../../docs/extensions/audio2text.md).

## Run it

Node 20+, from the repository root after `npm install`:

```bash
cd extensions/audio2text
npm run demo                          # the whole flow offline: a made-up blog, the mock engine, out/demo/

npm run enable -- --blog <channel>    # off by default; the blog is saved, later commands need no --blog
npm run scan -- --limit 40            # posts with recordings; nothing is downloaded
npm run cli -- set transcribe_archive true                   # posts published before the first "enable" are the archive
npm run cli -- set media_kinds voice,video_note,video        # default: voice,video_note
npm run transcribe -- --limit 40      # or --slug <slug> (repeat), --force, --confirm
open out/<channel>.seomeow.com/index.html                    # the blocks as they would sit under the posts
npm run cli -- hide <slug>            # hide one post's transcript (kept); show <slug> brings it back
npm run disable                       # output of every blog removed, nothing fetched; settings, blog, transcripts kept
```

The blog (`<channel>`: a channel username, `@name`, t.me link, host or URL): `enable`, `scan` or
`transcribe` with `--blog` save it in `.data/state.json`; `build`, `hide`, `show`, `status` and the
next `scan` use it. `--blog` on any other command applies to that command only. `SEOMEOW_AUDIO2TEXT_BLOG`
counts only while no blog is saved. There is no default blog: without one, the commands that need it
stop with exit 2 and send no request. `disable`, `enable`, `forget` and `reset` act on every blog with
stored transcripts.

The archive boundary is the first `enable`; it survives `disable`/`enable` (posts published while off
count as new and are transcribed on the next run), only `reset` clears it.

Output in `out/<blog host>/`: `index.html` (preview), `blocks/<slug>.html` (block + JSON-LD),
`resources/<slug>.json` (`TgMediaResource`), `report.json`. Transcripts: `.data/transcripts/<host>/<n>.json`.
Exit codes: 0 ok, 1 error, 2 configuration, 3 the extension is off, 4 the archive needs `--confirm`.

## Speech engines

| Engine | Environment | Where the recording goes |
|---|---|---|
| `mock` | nothing set | nowhere: a placeholder marked as a demo, no JSON-LD |
| `whispercpp` | `SEOMEOW_AUDIO2TEXT_WHISPER_MODEL=/path/ggml-large-v3-turbo.bin` (+ `whisper-cli` and `ffmpeg` on PATH: `brew install whisper-cpp ffmpeg`) | stays on the machine, no key |
| `openai` | `OPENAI_BASE_URL` on 127.0.0.1 (no key, counts as local); a remote one (OpenAI, Groq) only with `SEOMEOW_AUDIO2TEXT_PROVIDER=openai` and `OPENAI_API_KEY`; `SEOMEOW_AUDIO2TEXT_MODEL` (default `whisper-1`) | that provider |

A paid remote engine is never picked on its own: an `OPENAI_API_KEY` that is already in the environment
is ignored until `SEOMEOW_AUDIO2TEXT_PROVIDER=openai` (`status` says so). Once chosen, every new
recording goes to it without `--confirm`; only the archive asks for `--confirm`.

Any OpenAI-compatible `POST /audio/transcriptions` works: OpenAI, Groq, a self-hosted faster-whisper
or speaches server, or whisper.cpp's own server:
`whisper-server -m <model> -l auto --inference-path /v1/audio/transcriptions --convert --port 8178`
with `OPENAI_BASE_URL=http://127.0.0.1:8178/v1`. Without `-l auto` whisper-server translates speech
into English (found on a live run).

Run on 01.12.2026 against live blogs: `alexandr-palchikov.seomeow.com`, 40 posts, 8 recordings found,
7 transcribed (10.96 minutes) with whisper.cpp 1.9.6 and `ggml-large-v3-turbo` on an Apple M3 Pro
(a 3:23 voice message in 17.6 s); `themistervo.seomeow.com`, 2 voice messages through whisper-server as
an OpenAI-compatible engine; again with 0.1.1 on `themistervo` in a clean folder with `--blog` given once
(`hide`, `build`, `disable`, `enable` without it). The OpenAI cloud path is covered by tests against a
stub, not run with a real key.

Guards: `SEOMEOW_AUDIO2TEXT_MAX_MB` (100), `SEOMEOW_AUDIO2TEXT_DOWNLOAD_TIMEOUT_S` (900, a stalled
CDN download ends as `timeout`), `max_duration_minutes` (10, checked before the engine),
`SEOMEOW_AUDIO2TEXT_MAX_MINUTES_PER_RUN` (60), the archive only with `transcribe_archive` and, for a
paid remote engine, `--confirm`; a stored transcript is never sent again while the file size is the same.

## Tests

```bash
npx vitest run extensions/audio2text    # from the repository root, no network, no engine
```

## Limits of this minimum

The blocks live in `out/`. The SeoMeow blog itself shows no transcript yet: that needs storage in
the backend (`TG_MEDIA` resources, a job with limits) and the block plus the `noindex` rule in the blog
(private repositories, the team's tasks V1-V4 in the doc). Polling, not webhooks. Recordings without
speech can come back as "Thank you." (hide them; a VAD guard is contributor task 3).
