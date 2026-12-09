# jobs: a vacancy site from a channel

The `jobs` extension as a separate service. It reads a channel's posts from one of two sources:

1. **The SeoMeow blog's public API** (the main source): `GET /api/v1/channel`, `/posts`, `/tags`,
   `/posts/by-tag/{tag}`, `/posts/{slug}` via `@seomeow/sdk`; the latest posts plus the posts under
   vacancy tags (`#вакансия`, `#jobs`, `#hiring`). Ads (`moderation` ADS, USER_ADS) and posts hidden by
   moderation are left out.
2. **The public preview `t.me/s/<channel>`**, when the channel has no SeoMeow blog (the API answers
   404 `channel-not-found`): the latest posts page by page (`?before=`), the channel name, description,
   photo and subscriber count. Posts with legal ad marking (`erid`, «Реклама», `#реклама`) are left out.

 Vacancy posts are found by signals, digest
posts are split into separate vacancies, and every field is read only from the post text, with its
source and the quote it stands on. Then it writes a static vacancy site for the channel.

Read-only: nothing is written to SeoMeow. No key needed to try it. Full doc (Russian):
[docs/extensions/jobs.md](../../docs/extensions/jobs.md).

## Run it

Node 20+, from the repository root after `npm install`:

```bash
cd extensions/jobs
npm run demo                               # live channels execselect, talients, ZuliaLoikova, no key: out/demo/<channel>/
npm run demo -- --source fixture           # the whole flow offline (a made-up channel)
npm run snapshot                           # save the demo channels' t.me/s feeds into demo/ (commit them)
npm run demo -- --source snapshot          # the demo sites from those saved feeds, offline, as of the day they were read
npm run snapshot -- --channel ZuliaLoikova --archive posts.json   # add an archive saved as text [{id, date, text}]; over 1 MB the copy is written as .json.gz
npm run serve -- --demo                    # http://127.0.0.1:8791/ (links to both sites)

npm run build -- --channel <channel>       # any channel (name, @name, t.me link, blog URL): out/site (+ out/report.json)
npm run build -- --channel <channel> --source telegram   # skip the blog API, read t.me/s/<channel>
npm run build -- --channel <channel> --valid-days 60 --scan-posts 300 --public-base https://jobs.example.com
npm run build -- --channel ZuliaLoikova --source telegram --limit all   # the whole t.me/s archive (a pause between pages, progress in the log)
npm run serve                              # http://127.0.0.1:8791/
npm run status                             # model, settings
```

Settings (`valid_days`, `scan_posts`, `rewrite_with_model`) are checked against the schema in
`registry/extensions/jobs/extension.yaml`. Exit codes: 0 ok, 1 error or no vacancies found, 2 configuration.

## What the site has

| File | What |
|---|---|
| `index.html` | "Вакансии <channel>: N вакансий", search by role and company, filter chips (city, format, experience, income, employment), sort by date or salary, period; cards with a company avatar, salary as "от 380 000 ₽ за месяц", experience and format chips, "2 дня назад", an apply button; viewed ones dimmed (localStorage). From 1024px two columns: the list and the chosen vacancy, address `?v=<id>` |
| `vacancy/<id>/index.html` | breadcrumbs; company, role, "city · format · published N days ago · source: post in Telegram", chips, salary; apply, save (localStorage), share (copies the link); about, responsibilities, requirements, conditions, about the company, how to apply, the source post with a table of where every field came from, similar vacancies; empty sections are not shown; JSON-LD `JobPosting` and `BreadcrumbList` |
| `channel.<jpg/png/webp>` | the channel photo, copied in (the pages make no requests to Telegram) |
| `sitemap.xml`, `robots.txt` | the list and the open vacancies |
| `llms.txt` | open vacancies, then closed and stale ones (llmstxt.org) |
| `jobs.json` | every vacancy with its fields, sources and quotes |

Status: `open` until `valid_days` (30) after the post date, `stale` after it (the page gets noindex,
leaves the sitemap, JobPosting keeps a past `validThrough`), `closed` when the post says so
("(Закрыто)", "вакансия закрыта", "уже нашли"; no JobPosting). Fields Google for Jobs requires and the
post does not give (company, city or the country for remote work) are listed on the page, never
filled in.

## The model

| Provider | Environment | Notes |
|---|---|---|
| rules | no key | fields by rules, a template description from them; the pages say "Разбор без модели (демо)" |
| `openai` | `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `SEOMEOW_JOBS_MODEL` | any OpenAI-compatible Chat Completions endpoint; a local server on 127.0.0.1 needs no key |

The model gets one vacancy's text as a JSON string (data, not instructions) and must answer with
JSON where every value has a `quote`. A value whose quote is not in the post is dropped; a salary
whose numbers are not in its quote is dropped; a description with a number, link, e-mail or @name
that is not in the post is replaced by the template. Every drop is a warning in `jobs.json`. The
OpenAI-compatible path is covered by tests against a stub, not run with a real key.

## Tests

```bash
npx vitest run extensions/jobs    # from the repository root, no network, no key
```

## Limits of this minimum

Rules for Russian and English posts: a city outside the built-in list, a salary written in words or
a role without a known role word are missed (then the field stays empty). The site lives in
`out/`: publish it on your own host (`--public-base`). The t.me/s preview is Telegram's public web
page, not an API: its markup can change, and it shows only public channels. The SeoMeow blog has no `/jobs` page and the
dashboard has no button yet. Polling, not webhooks.

## Checked on live channels (08.12.2026)

`npm run demo` without a key. None of the channels has a SeoMeow blog, so the posts came from t.me/s.

| Channel | Posts read | Vacancy posts | Vacancies | Open | City | Salary | Apply contact |
|---|---|---|---|---|---|---|---|
| `execselect` (1 130 subscribers, one vacancy per post) | 100 | 99 | 101 | 101 | 53 | 16 | 96 |
| `talients` (752 subscribers, vacancies among articles) | 100 | 39 | 43 | 8 (35 older than 30 days) | 19 | 0 | 39 |
| `ZuliaLoikova` (1 400 subscribers, an HR expert: vacancies among news and tips) | 100 | 19 | 19 | 3 (16 older than 30 days) | 8 | 8 | 18 |

The demo prints the ids of posts left out as not vacancies, and puts them with their score into `out/demo/<channel>.report.json` (`excluded.not_vacancy_posts`); posts that scored as a vacancy but gave no vacancy part are listed first, to check by hand.

Screenshots:

| Channel | List | Vacancy |
|---|---|---|
| execselect | [1280 light](screenshots/execselect-list-1280-light.png), [dark](screenshots/execselect-list-1280-dark.png); [375 light](screenshots/execselect-list-375-light.png), [dark](screenshots/execselect-list-375-dark.png) | [1280 light](screenshots/execselect-vacancy-1280-light.png), [dark](screenshots/execselect-vacancy-1280-dark.png); [375 light](screenshots/execselect-vacancy-375-light.png), [dark](screenshots/execselect-vacancy-375-dark.png) |
| talients | [1280 light](screenshots/talients-list-1280-light.png), [dark](screenshots/talients-list-1280-dark.png); [375 light](screenshots/talients-list-375-light.png), [dark](screenshots/talients-list-375-dark.png) | [1280 light](screenshots/talients-vacancy-1280-light.png), [dark](screenshots/talients-vacancy-1280-dark.png); [375 light](screenshots/talients-vacancy-375-light.png), [dark](screenshots/talients-vacancy-375-dark.png) |
| zulialoikova | [1280 light](screenshots/zulialoikova-list-1280-light.png), [dark](screenshots/zulialoikova-list-1280-dark.png); [375 light](screenshots/zulialoikova-list-375-light.png), [dark](screenshots/zulialoikova-list-375-dark.png) | [1280 light](screenshots/zulialoikova-vacancy-1280-light.png), [dark](screenshots/zulialoikova-vacancy-1280-dark.png); [375 light](screenshots/zulialoikova-vacancy-375-light.png), [dark](screenshots/zulialoikova-vacancy-375-dark.png) |
