/**
 * demo/avatar/report.html: what the avatar extension gives on its made-up demo blog
 * (demo-avatar.seomeow.com, extensions/avatar/src/fixtures.ts), built by the extension itself,
 * offline and without a model key: the answers to the demo questions of `npm run demo` (the most
 * relevant posts, or "no answer in the posts") and the analysis report. Nothing on the page is
 * typed by hand: every number and title comes from the service's output.
 */
import type { AskResult } from "../../extensions/avatar/src/answer.js"
import { FIXTURE_BLOG, fixtureBlogFetch } from "../../extensions/avatar/src/fixtures.js"
import { mockProvider } from "../../extensions/avatar/src/providers.js"
import type { Report } from "../../extensions/avatar/src/report.js"
import { AvatarService } from "../../extensions/avatar/src/service.js"
import { Installation, memoryStore } from "../../extensions/avatar/src/state.js"

import { connectButton, dateRu, dec, esc, finalBlock, footerLine, icon, MONTHS_SHORT, page, plural, sourcesBlock } from "./kit.js"

/** The questions `npm run demo` asks (extensions/avatar/src/cli.ts). */
export const AVATAR_QUESTIONS = ["как продвигать блог в поиске?", "что посоветуешь про кофе?", "сколько стоит квартира?"]

export interface AvatarDemo {
  asks: AskResult[]
  report: Report
}

/** Runs the extension on its demo blog, offline, in `workDir` (posts and report files land there). */
export async function loadAvatarDemo(workDir: string): Promise<AvatarDemo> {
  const installation = new Installation(memoryStore())
  installation.enable()
  const service = new AvatarService({
    blog: FIXTURE_BLOG,
    installation,
    provider: mockProvider(),
    dataDir: workDir,
    outDir: workDir,
    fetch: fixtureBlogFetch(),
    // The day the demo report was first collected: the page is the same on every build.
    now: () => new Date("2026-12-08T19:43:00Z"),
  })
  await service.refresh()
  const asks: AskResult[] = []
  for (const q of AVATAR_QUESTIONS) asks.push(await service.ask(q))
  const { report } = await service.report({ views: "telegram" })
  return { asks, report }
}

const POSTS: [string, string, string] = ["пост", "поста", "постов"]
const pct = (x: number) => `${Math.round(x * 100)}%`
const path = (url: string) => url.replace(/^https?:\/\/[^/]+/, "")

/** One found post as the answer lists it: title, date, the matching sentence, the post's address. */
const found = (s: AskResult["sources"][number]) =>
  `<li class="hit"><p class="t">${esc(s.title)} <span class="d">${dateRu(s.date)}</span></p>${s.snippet ? `<p class="q">${esc(s.snippet)}</p>` : ""}<p class="u">${icon.link}${esc(path(s.url))}</p></li>`

function chat(a: AskResult, shown = 3): string {
  const ask = `<p class="me">${esc(a.question)}</p>`
  if (a.mode === "no-match") return `<div class="chat">${ask}<div class="bot"><p class="none">${esc(a.answer)}</p></div></div>`
  const head = a.sources.slice(0, shown).map(found).join("")
  const rest = a.sources.slice(shown)
  return `<div class="chat">${ask}<div class="bot"><p class="lead">${plural(a.sources.length, POSTS)} канала по словам вопроса:</p><ol class="hits">${head}</ol>${
    rest.length ? `<details><summary>Ещё ${plural(rest.length, POSTS)}</summary><ol class="hits" start="${shown + 1}">${rest.map(found).join("")}</ol></details>` : ""
  }</div></div>`
}

type Ranked = { title: string; date: string; views: number; vs_month: number }

/** Posts against the usual post of their month (1.0): the bar grows right when above, left when below. */
function bars(rows: Ranked[], max: number): string {
  return rows
    .map((r) => {
      const up = r.vs_month >= 1
      const w = (Math.abs(r.vs_month - 1) / (max - 1 || 1)) * 50
      return `<li><span class="bt">${esc(r.title)}</span><span class="track" aria-hidden="true"><span class="mid"></span><span class="fill ${up ? "up" : "down"}" style="${up ? "left:50%" : `left:${(50 - w).toFixed(1)}%`};width:${w.toFixed(1)}%"></span></span><span class="bx ${up ? "up" : "down"}">×${dec(r.vs_month)}</span></li>`
    })
    .join("")
}

/** Each theme as a span from its first to its last post, over the months of the channel. */
function spans(r: Report, faded: Set<string>, fresh: Set<string>): string {
  if (!r.period || !r.themes) return ""
  const from = new Date(`${r.period.from.slice(0, 7)}-01T00:00:00Z`).getTime()
  const end = new Date(r.period.to)
  const to = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 1)
  const x = (iso: string) => ((new Date(iso).getTime() - from) / (to - from)) * 100
  const months: string[] = []
  for (let d = new Date(from); d.getTime() < to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push(MONTHS_SHORT[d.getUTCMonth()]!)
  const rows = r.themes.words.slice(0, 6).map((t) => {
    const cls = faded.has(t.label) ? " gone" : fresh.has(t.label) ? " new" : ""
    const left = x(t.first)
    const width = Math.max(x(t.last) - left, 2)
    return `<li><span class="sl">${esc(t.label)}</span><span class="lane"><span class="span${cls}" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%" title="${esc(`${plural(t.posts, POSTS)}, ${dateRu(t.first)} - ${dateRu(t.last)}`)}"></span></span><span class="sn">${t.posts}</span></li>`
  })
  return `<ul class="spans" role="img" aria-label="${esc(`Темы канала по месяцам: ${r.themes.words.slice(0, 6).map((t) => `${t.label} с ${dateRu(t.first, false)} по ${dateRu(t.last, false)}`).join("; ")}`)}">${rows.join("")}</ul><div class="axis" aria-hidden="true"><span></span><span class="months">${months.map((m) => `<i>${m}</i>`).join("")}</span><span></span></div>`
}

const CSS = `
.chat { display: grid; gap: var(--space-3); margin-top: var(--space-5); }
.me { justify-self: end; max-width: 80%; background: var(--color-primary); color: var(--color-on-primary); border-radius: 16px 16px 4px 16px; padding: var(--space-2) var(--space-4); font-weight: var(--weight-semibold); }
.bot { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 16px 16px 16px 4px; padding: var(--space-4); }
.bot .lead { font-size: var(--text-sm); color: var(--color-text-secondary); margin-bottom: var(--space-3); }
.bot .none { color: var(--color-heading); font-weight: var(--weight-semibold); }
ol.hits { margin: 0; padding: 0 0 0 var(--space-5); display: grid; gap: var(--space-3); }
ol.hits li::marker { color: var(--color-text-muted); font-weight: var(--weight-semibold); }
.hit .t { font-weight: var(--weight-semibold); color: var(--color-heading); }
.hit .d { font-weight: var(--weight-normal); font-size: var(--text-xs); color: var(--color-text-muted); white-space: nowrap; }
.hit .q { margin-top: 2px; padding-left: var(--space-3); border-left: 2px solid var(--color-accent); color: var(--color-text); font-size: var(--text-sm); }
.hit .u { display: inline-flex; gap: 4px; align-items: center; margin-top: 2px; font-family: var(--font-mono); font-size: 11px; color: var(--color-text-muted); overflow-wrap: anywhere; }
.bot details { margin-top: var(--space-3); }
.bot details ol { margin-top: var(--space-3); }
.chat + .chat { margin-top: var(--space-5); }
section .chat { margin-top: 0; }
ul.rank { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
ul.rank li { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 52px; gap: var(--space-3); align-items: center; font-size: var(--text-sm); }
.bt { color: var(--color-heading); min-width: 0; }
.track { position: relative; height: 10px; border-radius: var(--radius-full); background: var(--color-surface-2); }
.mid { position: absolute; left: 50%; top: -4px; bottom: -4px; width: 2px; background: var(--color-text-secondary); }
.fill { position: absolute; top: 0; bottom: 0; border-radius: var(--radius-full); }
.fill.up { background: var(--color-primary); }
.fill.down { background: var(--color-border-strong); }
.bx { font-weight: var(--weight-extrabold); text-align: right; font-variant-numeric: tabular-nums; }
.bx.up { color: var(--color-heading); }
.bx.down { color: var(--color-text-muted); }
.cap { font-size: var(--text-xs); color: var(--color-text-muted); text-transform: uppercase; letter-spacing: .04em; margin: var(--space-4) 0 var(--space-2); }
.cap:first-of-type { margin-top: 0; }
.legend { display: flex; align-items: center; gap: var(--space-2); justify-content: flex-end; font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-3); }
.legend i { width: 2px; height: 12px; background: var(--color-text-secondary); display: inline-block; }
ul.spans { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
ul.spans li, .axis { display: grid; grid-template-columns: 96px minmax(0, 1fr) 28px; gap: var(--space-3); align-items: center; font-size: var(--text-sm); }
.sl { color: var(--color-heading); font-weight: var(--weight-semibold); }
.sn { color: var(--color-text-muted); font-size: var(--text-xs); text-align: right; }
.lane { position: relative; height: 14px; border-radius: var(--radius-full); background: var(--color-surface-2); }
.span { position: absolute; top: 0; bottom: 0; border-radius: var(--radius-full); background: var(--color-border-strong); }
.span.gone { background: var(--color-warning); }
.span.new { background: var(--color-success); }
.axis { margin-top: var(--space-2); }
.months { display: flex; border-top: 1px solid var(--color-border-strong); }
.months i { flex: 1; font-style: normal; font-size: var(--text-xs); color: var(--color-text-muted); padding-top: 3px; }
.key { display: flex; flex-wrap: wrap; gap: var(--space-4); margin-top: var(--space-3); font-size: var(--text-xs); color: var(--color-text-secondary); }
.key span { display: inline-flex; align-items: center; gap: 6px; }
.key i { width: 18px; height: 8px; border-radius: var(--radius-full); display: inline-block; }
.key .gone { background: var(--color-warning); }
.key .new { background: var(--color-success); }
ol.ideas { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-3); }
.idea { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-lg); }
.box { width: 20px; height: 20px; margin-top: 2px; border: 2px solid var(--color-border-strong); border-radius: 6px; }
.idea .do { font-weight: var(--weight-semibold); color: var(--color-heading); }
.idea .why { font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-1); }
.idea .on { font-size: var(--text-xs); color: var(--color-text-secondary); margin-top: var(--space-1); }
@media (max-width: 639px) {
  .me { max-width: 92%; }
  .bot { padding: var(--space-3); }
  ul.rank li { grid-template-columns: minmax(0, 1fr) 52px; }
  ul.rank .track { grid-column: 1 / -1; grid-row: 2; }
  ul.spans li, .axis { grid-template-columns: 76px minmax(0, 1fr) 20px; gap: var(--space-2); }
  .months i:nth-child(even) { visibility: hidden; }
}
`

export function renderAvatarDemo(d: AvatarDemo): string {
  const r = d.report
  const first = d.asks.find((a) => a.mode !== "no-match" && a.sources.length) ?? d.asks[0]!
  const none = d.asks.find((a) => a.mode === "no-match")
  const res = r.resonance?.available ? r.resonance : undefined
  const ev = r.evolution
  const fadedTheme = ev?.faded[0]
  const words = r.themes?.words ?? []
  const fresh = words.find((t) => ev?.rising.includes(t.label) && fadedTheme && t.first > fadedTheme.last)
  const topTheme = res?.themes[0]
  const tone = r.tone
  const ideas = (r.ideas?.items ?? []).filter((it, i, all) => {
    const key = it.sources.map((s) => s.slug).sort().join(",")
    return all.findIndex((o) => o.sources.map((s) => s.slug).sort().join(",") === key) === i
  })
  const max = res ? Math.max(...[...res.top, ...res.low].map((x) => Math.max(x.vs_month, 2 - x.vs_month))) : 2

  const body = `<header>
<p class="kicker"><span class="pill">Пример</span><span>выдуманный демо-канал «${esc(r.channel)}» · ${plural(r.posts, POSTS)} · без ключа модели</span></p>
<h1><em>Спроси канал - ответ из его постов.</em> На «${esc(first.question)}» нашлось ${plural(first.sources.length, POSTS)}.</h1>
${chat(first)}
<div class="cta">${connectButton("avatar")}<a class="alt" href="#report">Разбор канала ↓</a></div>
</header>

${none ? `<section aria-labelledby="h-none"><h2 id="h-none">Ответа в постах нет - так и говорит</h2>${chat(none)}
<details><summary>Почему так</summary><p>Ответ собирается только из постов канала. Нет подходящих постов - нет ответа, ничего не придумывается. С ключом модели (OpenAI, Anthropic или своя по адресу) ответ пишется словами по найденным постам и со ссылками на них; без ключа - список постов, как здесь.</p></details></section>` : ""}

${
  res && topTheme
    ? `<section id="report" aria-labelledby="h-res"><h2 id="h-res">Про «${esc(topTheme.label)}» читают в ${dec(topTheme.vs_month)} раза больше обычного</h2>
<p class="cap">Заходит</p><ul class="rank">${bars(res.top.slice(0, 3), max)}</ul>
<p class="cap">Не заходит</p><ul class="rank">${bars(res.low.slice(0, 3), max)}</ul>
<p class="legend"><i></i>обычный пост своего месяца, ×1</p>
<details><summary>Как считали</summary><p>${esc(res.note)} Медиана по каналу - ${res.median} просмотров, посчитано по ${plural(res.posts_with_views, POSTS)}.</p><p>Темы по просмотрам: ${res.themes.slice(0, 5).map((t) => `${esc(t.label)} ×${dec(t.vs_month)}`).join(", ")}.</p></details></section>`
    : ""
}

${
  fadedTheme && fresh
    ? `<section aria-labelledby="h-ev"><h2 id="h-ev">«${esc(fadedTheme.label)}» ушёл из канала после ${dateRu(fadedTheme.last, false)}, пришёл «${esc(fresh.label)}»</h2>
${spans(r, new Set(ev!.faded.map((f) => f.label)), new Set([fresh.label]))}
<p class="key"><span><i class="gone"></i>ушло за последние 3 месяца</span><span><i class="new"></i>появилось</span></p>
<details><summary>Что ещё видно по месяцам</summary><ul>${ev!.summary.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details></section>`
    : ""
}

${
  tone
    ? `<section aria-labelledby="h-tone"><h2 id="h-tone">Пишет ${tone.short_share >= 0.5 ? "коротко" : "длинно"} и ${tone.address.vy_posts > tone.address.ty_posts ? "на «вы»" : tone.address.ty_posts > tone.address.vy_posts ? "на «ты»" : "без обращений"}</h2>
<ul class="chips"><li>${plural(tone.avg_chars, ["знак", "знака", "знаков"])} в среднем</li><li>«я» в ${pct(tone.first_person.singular_share)} постов</li><li>вопросы в ${pct(tone.question_share)} постов</li><li>на «вы» - ${tone.address.vy_posts}, на «ты» - ${tone.address.ty_posts}</li></ul>
<details><summary>Все счётчики тона</summary><ul>${tone.summary.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p>Оценка по счётчикам в тексте, не моделью.</p></details></section>`
    : ""
}

${
  ideas.length
    ? `<section aria-labelledby="h-ideas"><h2 id="h-ideas">${plural(ideas.length, ["идея", "идеи", "идей"])} следующих постов - из этих цифр</h2><ol class="ideas">${ideas
        .map(
          (it) =>
            `<li class="idea"><span class="box" aria-hidden="true"></span><div><p class="do">${esc(it.idea)}</p><p class="why">почему: ${esc(it.why)}</p>${it.sources.length ? `<p class="on">посты: ${it.sources.map((s) => `«${esc(s.title)}»`).join(", ")}</p>` : ""}</div></li>`,
        )
        .join("")}</ol>
<details><summary>Как придуманы</summary><p>${r.ideas?.method === "model" ? "Моделью по цифрам отчёта." : "По правилам из цифр отчёта, без модели: тема, которая пропала; тема и пост, которые заходят лучше обычного; вопрос из поста без отдельного ответа."}</p></details></section>`
    : ""
}

${finalBlock("avatar", "Спроси свой канал и посмотри его разбор")}

${sourcesBlock(
  [
    { name: `Выдуманный демо-блог ${FIXTURE_BLOG.replace(/^https:\/\//, "")}`, what: `посты из кода расширения (extensions/avatar/src/fixtures.ts); реклама (${r.excluded.ads}) и скрытые модерацией (${r.excluded.violation}) не учитываются` },
    ...(res ? [{ name: `Выдуманная лента ${res.source.replace(/^https:\/\//, "")}`, what: "просмотры постов, из того же файла" }] : []),
  ],
  "Собрано самим расширением, офлайн и без ключа модели. Канала и адресов постов на самом деле нет.",
)}
${footerLine("avatar", "Цифровой аватар")}`

  return page({ title: "Пример: вопрос к постам канала и его разбор", css: CSS, body })
}
