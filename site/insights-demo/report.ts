/**
 * The insights example page (demo/insights/index.html): the report an author gets, built from the
 * saved public data of one real channel (snapshot.json, see snapshot.ts). No network, no dashboard.
 *
 * Same rules as the bot report (seo-meow/blogs docs/insights-digest-skill.md): every number on the
 * page comes from the snapshot and names its source and date; at most three numbers at the top; each
 * step leans on a number or a search query shown above it; "ты", no SEO words. What only the dashboard
 * knows (visits from search and AI assistants, clicks to Telegram) is a placeholder without numbers.
 */
import { readFileSync } from "node:fs"

import { type Snapshot, SNAPSHOT_FILE, type SuggestSet, type TgPost } from "./snapshot.js"

const DAY = 86_400_000

export function readInsightsSnapshot(file = SNAPSHOT_FILE): Snapshot {
  return JSON.parse(readFileSync(file, "utf8")) as Snapshot
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** 10376 -> "10 376" with a no-break space, as in the bot report. */
export const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")
/** 2.31 -> "2,3". */
const times = (x: number) => x.toFixed(1).replace(".", ",")

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"]
const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"]
/** "25 дек" (UTC). */
const dateShort = (iso: string) => `${new Date(iso).getUTCDate()} ${MONTHS_SHORT[new Date(iso).getUTCMonth()]}`
/** "8 декабря 2026" (UTC: the day the snapshot was read). */
export function dateRu(iso: string | Date, year = true): string {
  const d = new Date(iso)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ""}`
}

const FORMAT: Record<TgPost["format"], string> = {
  text: "текст",
  "photo+text": "фото с текстом",
  "video+text": "видео с текстом",
  video: "видео без текста",
  round: "кружок (видео без текста)",
  photo: "фото без текста",
  other: "без текста",
}
const hasVideo = (p: TgPost) => p.format === "video" || p.format === "video+text" || p.format === "round"

/** Kazakh and other non-Russian Cyrillic suggestions are dropped. */
const NOT_RUSSIAN = /[әғқңөұүһіїєў]/i
/** The author writes posts, not orders services: suggestions about buying are not offered as topics. */
const COMMERCIAL = /(цена|стоимость|заказать|купить|услуги|агентство)/i
/** Words of the trade, not of the reader: the page talks to an author. */
const JARGON = /\b(geo|seo)\b|сео/i
/** Emoji and their selectors are dropped from post lines shown on the page (no emoji in this repo). */
const clean = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim()

/** 1 просмотр, 2 просмотра, 5 просмотров. */
export function viewsWord(n: number): string {
  const m10 = n % 10
  const m100 = n % 100
  return m10 === 1 && m100 !== 11 ? "просмотр" : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "просмотра" : "просмотров"
}
export const views = (n: number) => `${num(n)} ${viewsWord(n)}`
const PROPER: Record<string, string> = { россии: "России", россия: "Россия", россию: "Россию" }
const proper = (s: string) => s.replace(/[а-яё]+/gi, (w) => PROPER[w.toLowerCase()] ?? w)

const words = (s: string) => s.toLowerCase().replace(/ё/g, "е").match(/[a-zа-я0-9]+/g) ?? []
const stem = (w: string) => w.slice(0, 5)

/** A suggestion is in a title when every word of 4+ letters (by its first 5 letters) is in that title. */
export function titleWith(query: string, titles: string[]): string | undefined {
  const need = words(query).filter((w) => w.length >= 4 && !/^\d+$/.test(w)).map(stem)
  if (need.length === 0) return undefined
  return titles.find((t) => {
    const have = new Set(words(t).map(stem))
    return need.every((w) => have.has(w))
  })
}

export interface Topic {
  post: TgPost
  blogTitle?: string
  seed: string
  topic?: string
  /** Up to four suggestions: both engines first, then Yandex, then Google. */
  queries: { text: string; yandex: boolean; google: boolean; inTitle?: string }[]
  yandexUrl?: string
  googleUrl?: string
}

export interface Step {
  kind: "post" | "rename" | "write" | "pin"
  text: string
  basis: string
  href: string
  /** rename: the blog title now; rename and write: the ready title; mark: the words that come from the search. */
  old?: string
  title?: string
  mark?: string
}

export interface InsightsReport {
  readAt: string
  channel: Snapshot["channel"]
  from: string
  posts: TgPost[]
  views: number
  median: number
  best: TgPost
  ratio: number
  last: TgPost
  daysSince: number
  top: TgPost[]
  chips: string[]
  topHeading: string
  medianChars: number
  topics: Topic[]
  blogTotal: number
  /** Each step is a ready edit: what to do, the edit itself (old title -> new, a ready title) and why. */
  steps: Step[]
  sources: { name: string; url: string; what: string }[]
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export function buildReport(snap: Snapshot): InsightsReport {
  const now = new Date(snap.read_at).getTime()
  const fromMs = now - 365 * DAY
  const posts = snap.telegram.posts.filter((p) => new Date(p.date).getTime() >= fromMs && p.views !== null)
  if (posts.length < 3) throw new Error("insights demo: fewer than 3 posts with views in the last 12 months")
  const total = posts.reduce((s, p) => s + (p.views ?? 0), 0)
  const med = median(posts.map((p) => p.views!))
  const byViews = [...posts].sort((a, b) => b.views! - a.views! || a.id - b.id)
  const best = byViews[0]!
  const last = [...posts].sort((a, b) => b.date.localeCompare(a.date))[0]!
  const daysSince = Math.floor((now - new Date(last.date).getTime()) / DAY)

  const top = byViews.slice(0, 3)
  // What the three have in common, only what is visible on the posts themselves: short chips plus a heading.
  const chips: string[] = []
  const first = top.reduce((a, p) => (p.date < a ? p.date : a), top[0]!.date)
  const lastTop = top.reduce((a, p) => (p.date > a ? p.date : a), top[0]!.date)
  const spanDays = Math.round((new Date(lastTop).getTime() - new Date(first).getTime()) / DAY)
  const together = spanDays <= 21
  if (together) chips.push(`${dateShort(first)} - ${dateShort(lastTop)}`)
  const video = top.filter(hasVideo).length
  if (video >= 2) chips.push(video === 3 ? "видео во всех трёх" : "видео в 2 из 3")
  const maxChars = Math.max(...top.map((p) => p.chars))
  const medianChars = median(posts.map((p) => p.chars))
  const short3 = maxChars < 200 && maxChars < medianChars
  if (short3) chips.push(`до ${maxChars} знаков`)
  const topHeading = short3 && together ? `Три лучших поста - короткие и вышли за ${spanDays} дней` : short3 ? "Три лучших поста - короткие" : together ? `Три лучших поста вышли за ${spanDays} дней` : "Три лучших поста за год"

  const blogTitles = snap.blog.posts.map((b) => b.title)
  const topics: Topic[] = []
  const seen = new Set<number>()
  for (const set of snap.suggest.sets) {
    if (seen.has(set.post_id)) continue
    seen.add(set.post_id)
    const post = snap.telegram.posts.find((p) => p.id === set.post_id)
    if (!post) continue
    const pair = snap.suggest.sets.filter((s) => s.post_id === set.post_id)
    const y = pair.find((s) => s.source === "yandex")
    const g = pair.find((s) => s.source === "google")
    const keep = (s?: SuggestSet) => (s?.suggestions ?? []).filter((q) => !NOT_RUSSIAN.test(q) && !COMMERCIAL.test(q) && !JARGON.test(q))
    const ys = keep(y)
    const gs = keep(g)
    const both = ys.filter((q) => gs.includes(q))
    const order = [...both, ...ys.filter((q) => !both.includes(q)), ...gs.filter((q) => !both.includes(q))].slice(0, 4)
    if (order.length === 0) continue
    topics.push({
      post,
      blogTitle: snap.blog.posts.find((b) => b.tg_id === post.id)?.title,
      seed: set.seed,
      topic: set.topic,
      queries: order.map((q) => ({ text: q, yandex: ys.includes(q), google: gs.includes(q), inTitle: titleWith(q, blogTitles) })),
      yandexUrl: y?.url,
      googleUrl: g?.url,
    })
  }

  // Three steps, each on a number or a query from above. Each takes about 15 minutes.
  const steps: InsightsReport["steps"] = []
  if (daysSince >= 21)
    steps.push({
      kind: "post",
      text: best.format === "round" ? "Запиши и выложи кружок, как лучший пост за год." : `Выложи пост в формате лучшего поста за год: ${FORMAT[best.format]}.`,
      basis: `${daysSince} дней без новых постов; лучший пост - ${FORMAT[best.format]}, ${views(best.views!)}`,
      href: "#numbers",
    })
  const rename = topics.find((t) => t.blogTitle && !titleWith(t.seed, [t.blogTitle]))
  if (rename)
    steps.push({
      kind: "rename",
      old: rename.blogTitle,
      title: `${capital(proper(rename.seed))}: ${lowerFirst(rename.blogTitle!)}`,
      mark: capital(proper(rename.seed)),
      text: `Поменяй заголовок поста «${rename.blogTitle}» в блоге: начни его со слов, которыми ищут эту тему, например «${capital(proper(rename.seed))}: ${lowerFirst(rename.blogTitle!)}».`,
      basis: `подсказка «${rename.queries[0]!.text}»; у поста ${views(rename.post.views!)} в Telegram`,
      href: "#queries",
    })
  const write = topics.find((t) => t !== rename && t.queries.some((q) => !q.inTitle))
  if (write) {
    const q = write.queries.find((x) => !x.inTitle)!
    steps.push({
      kind: "write",
      title: capital(proper(q.text)),
      mark: capital(proper(q.text)),
      text: `Напиши пост, который отвечает на запрос «${q.text}». Тема та же, что у поста «${short(write.blogTitle ?? clean(write.post.first_line))}», а в заголовках блога этих слов нет.`,
      basis: `подсказка ${q.yandex && q.google ? "Яндекса и Google" : q.yandex ? "Яндекса" : "Google"}; у того поста ${views(write.post.views!)}`,
      href: "#queries",
    })
  }
  if (steps.length < 3)
    steps.push({ kind: "pin", text: "Закрепи в канале лучший пост за год: его увидит каждый новый подписчик.", basis: `лучший пост - ${views(best.views!)}, в ${times(best.views! / med)} раза выше обычного`, href: "#top" })

  return {
    readAt: snap.read_at,
    channel: snap.channel,
    from: new Date(fromMs).toISOString(),
    posts,
    views: total,
    median: med,
    best,
    ratio: best.views! / med,
    last,
    daysSince,
    top,
    chips,
    topHeading,
    medianChars,
    topics,
    blogTotal: snap.blog.total,
    steps: steps.slice(0, 3),
    sources: [
      { name: "Публичная лента канала в Telegram", url: snap.telegram.source, what: "даты, просмотры, длина и формат постов" },
      { name: "Открытый API блога", url: snap.blog.source, what: `заголовки ${num(snap.blog.total)} постов блога` },
      { name: "Подсказки поиска Яндекса", url: "https://suggest.yandex.ru/", what: "что люди набирают в поиске по темам постов" },
      { name: "Подсказки поиска Google", url: "https://suggestqueries.google.com/", what: "то же в Google (язык ru)" },
    ],
  }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const lowerFirst = (s: string) => (/^[А-ЯЁA-Z][а-яёa-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s)
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** "кружок без слов" for the headline; other formats as in the list. */
const formatHero = (p: TgPost) => (p.format === "round" ? "кружок без слов" : FORMAT[p.format])
const CONNECT = "../../#/ext/insights?open=setup"
const icon = {
  eye: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>`,
  src: `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3H3v10h10v-3M9 2h5v5M14 2 7 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  play: `<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M5 3.5v9l7.5-4.5Z" fill="currentColor"/></svg>`,
  photo: `<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m3 12 3.5-4 2.5 3 1.5-1.5L13 12" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`,
  search: `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.5 10.5 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  lock: `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
  miss: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  check: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
}

/**
 * Every post of the year as a bar, in order, against the line of the usual post (the median); the
 * best one is labelled on its bar, and the silence since the last post is a shaded slot at the end.
 * Labels are HTML over the SVG, so they stay sharp at any width.
 */
function chart(r: InsightsReport): string {
  const posts = [...r.posts].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  const gapSlots = r.daysSince >= 21 ? 7 : 0
  const slots = posts.length + gapSlots
  const W = 100
  const H = 100
  const max = r.best.views! * 1.25
  const sw = W / slots
  const y = (v: number) => H - (H * v) / max
  const pct = (x: number) => `${x.toFixed(2)}%`
  const bars = posts
    .map((p, i) => {
      const x = i * sw + sw * 0.18
      const cls = p.id === r.best.id ? ' class="best"' : p.views! >= r.median ? ' class="up"' : ""
      return `<rect${cls} x="${x.toFixed(2)}" y="${y(p.views!).toFixed(2)}" width="${(sw * 0.64).toFixed(2)}" height="${(H - y(p.views!)).toFixed(2)}"><title>${dateRu(p.date)}: ${views(p.views!)}, ${FORMAT[p.format]}</title></rect>`
    })
    .join("")
  const gap = gapSlots ? `<rect class="gap" x="${(posts.length * sw).toFixed(2)}" y="0" width="${(gapSlots * sw).toFixed(2)}" height="${H}"/>` : ""
  const medY = y(r.median)
  const bi = posts.findIndex((p) => p.id === r.best.id)
  const months: string[] = []
  let prev = -1
  posts.forEach((p, i) => {
    const m = new Date(p.date).getUTCMonth()
    if (m !== prev) months.push(`<span${months.length % 2 ? ' class="alt"' : ""} style="left:${pct(i * sw)}">${MONTHS_SHORT[m]}</span>`)
    prev = m
  })
  const label = `Просмотры каждого поста за 12 месяцев, по порядку. Обычный пост: ${views(r.median)}. Лучший: ${views(r.best.views!)}, ${FORMAT[r.best.format]}, ${dateRu(r.best.date, false)}. После ${dateRu(r.last.date, false)} постов нет ${r.daysSince} дней.`
  return `<figure class="chart-wrap">
<div class="plot">
<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${gap}${bars}<line class="med" x1="0" x2="${W}" y1="${medY.toFixed(2)}" y2="${medY.toFixed(2)}" vector-effect="non-scaling-stroke"/></svg>
<span class="lbl best-lbl" style="left:${pct((bi + 0.5) * sw)};bottom:${pct(100 - y(r.best.views!))}" aria-hidden="true"><b>${num(r.best.views!)}</b> ${r.best.format === "round" ? "кружок" : FORMAT[r.best.format]}</span>
<span class="lbl med-lbl" style="bottom:${pct(100 - medY)}" aria-hidden="true">обычный пост: <b>${num(r.median)}</b></span>
${gapSlots ? `<span class="lbl gap-lbl" style="left:${pct(posts.length * sw)};width:${pct(gapSlots * sw)}" aria-hidden="true"><b>${r.daysSince} дней</b> без постов</span>` : ""}
</div>
<div class="months" aria-hidden="true">${months.join("")}</div>
</figure>`
}

/** The completion after the typed seed is bold, as in a search box; words of the seed are marked. */
function suggestion(q: Topic["queries"][number], seed: string): string {
  const engine = q.yandex && q.google ? "Яндекс, Google" : q.yandex ? "Яндекс" : "Google"
  const body = q.text.startsWith(seed) ? `<mark>${esc(seed)}</mark><b>${esc(q.text.slice(seed.length))}</b>` : `<b>${esc(q.text)}</b>`
  return `<li>${icon.search}<span class="sq">${body}</span><span class="eng">${engine}</span></li>`
}

function postCard(p: TgPost, r: InsightsReport, blogTitle?: string): string {
  const line = clean(p.first_line)
  const text = blogTitle && blogTitle.length > line.length ? blogTitle : line
  const media =
    p.format === "round"
      ? `<span class="m round">${icon.play}</span>`
      : hasVideo(p)
        ? `<span class="m video">${icon.play}</span>`
        : p.format.startsWith("photo")
          ? `<span class="m photo">${icon.photo}</span>`
          : ""
  const kind = p.format === "round" ? "кружок" : hasVideo(p) ? "видео" : p.format.startsWith("photo") ? "фото" : "текст"
  const ratio = p.views! / r.median
  const w = (p.views! / r.best.views!) * 100
  const med = (r.median / r.best.views!) * 100
  return `<li class="tp">
<a class="bubble" href="${esc(p.url)}">${media}${text ? `<span class="tx">${esc(short(text, 90))}</span>` : `<span class="tx muted">без текста</span>`}<span class="foot"><span class="kind">${kind}${p.chars ? ` · ${num(p.chars)} зн.` : ""}</span><span>${dateShort(p.date)}</span><span class="v">${icon.eye}${num(p.views!)}</span></span></a>
<div class="vs" aria-label="${esc(`${views(p.views!)}, в ${times(ratio)} раза больше обычного поста (${num(r.median)})`)}"><span class="x">×${times(ratio)}</span><span class="track"><span class="fill" style="width:${w.toFixed(1)}%"></span><span class="medtick" style="left:${med.toFixed(1)}%"></span></span></div>
</li>`
}

function stepHtml(s: Step): string {
  const box = `<span class="box" aria-hidden="true"></span>`
  const why = `<p class="why">почему: ${esc(s.basis)}</p>`
  const markIn = (t: string, m?: string) => (m && t.startsWith(m) ? `<mark>${esc(m)}</mark>${esc(t.slice(m.length))}` : esc(t))
  if (s.kind === "rename")
    return `<li class="st">${box}<div><p class="do">Поменять заголовок в блоге</p><p class="edit"><del>${esc(s.old!)}</del><span class="arrow" aria-hidden="true">↓</span><ins>${markIn(s.title!, s.mark)}</ins></p>${why}</div></li>`
  if (s.kind === "write")
    return `<li class="st">${box}<div><p class="do">Новый пост с готовым заголовком</p><p class="edit"><ins>${markIn(s.title!, s.mark)}</ins></p>${why}</div></li>`
  const what = s.kind === "post" ? (s.text.startsWith("Запиши") ? "Записать кружок" : s.text.replace(/\.$/, "")) : s.text.replace(/\.$/, "")
  return `<li class="st">${box}<div><p class="do">${esc(what)} <span class="time">~15 минут</span></p>${why}</div></li>`
}

const CSS = `
@font-face { font-family: "Inter"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("../../fonts/inter-cyrillic.woff2") format("woff2"); unicode-range: U+301, U+400-45F, U+490-491, U+4B0-4B1, U+2116; }
@font-face { font-family: "Inter"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("../../fonts/inter-latin.woff2") format("woff2"); unicode-range: U+0-FF, U+131, U+152-153, U+2000-206F, U+2212; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--color-bg-subtle); color: var(--color-text); font: var(--weight-normal) var(--text-base) / var(--leading-normal) var(--font-sans); -webkit-font-smoothing: antialiased; }
main { max-width: 760px; margin: 0 auto; padding: var(--space-6) var(--space-4) var(--space-16); }
a { color: var(--color-link); text-underline-offset: 2px; transition: opacity var(--duration-base) var(--ease-standard); }
a:hover { opacity: .8; }
a:focus-visible, .btn:focus-visible, summary:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: var(--radius-sm); }
p { margin: 0; }
mark { background: var(--color-warning-soft); color: inherit; border-radius: 3px; padding: 0 2px; }
.kicker { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; font-size: var(--text-xs); color: var(--color-text-muted); margin: 0 0 var(--space-4); }
.kicker a { color: inherit; }
.pill { display: inline-flex; align-items: center; height: 22px; padding: 0 var(--space-2); border-radius: var(--radius-full); background: var(--color-warning-soft); color: var(--color-warning); font-weight: var(--weight-semibold); }
h1 { font-size: var(--text-4xl); line-height: 1.08; letter-spacing: -0.03em; font-weight: var(--weight-extrabold); color: var(--color-heading); margin: 0 0 var(--space-5); text-wrap: balance; }
h1 em { font-style: normal; color: var(--color-warning); display: block; }
h2 { font-size: var(--text-xl); line-height: 1.2; letter-spacing: -0.02em; color: var(--color-heading); margin: 0 0 var(--space-4); text-wrap: balance; }
section { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-xl); padding: var(--space-5); margin-top: var(--space-4); }
.nums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
.nums li { position: relative; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-3); }
.nums b { display: block; font-size: var(--text-2xl); line-height: 1.15; font-weight: var(--weight-extrabold); color: var(--color-heading); letter-spacing: -0.025em; font-variant-numeric: tabular-nums; }
.nums span { display: block; font-size: var(--text-sm); color: var(--color-text-secondary); line-height: 1.35; margin-top: var(--space-1); }
.nums .s { position: absolute; top: var(--space-2); right: var(--space-2); color: var(--color-text-muted); display: inline-flex; padding: 4px; }
.cta { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-5); }
.btn { display: inline-flex; align-items: center; justify-content: center; height: var(--control-h-lg); padding: 0 var(--space-5); border-radius: var(--radius-md); background: var(--color-primary); color: var(--color-on-primary); font-size: var(--text-base); font-weight: var(--weight-semibold); text-decoration: none; box-shadow: var(--shadow-primary); transition: background-color var(--duration-base) var(--ease-standard); }
.btn:hover { background: var(--color-primary-hover); opacity: 1; }
.cta .alt { font-size: var(--text-sm); color: var(--color-text-secondary); }
/* chart */
.chart-wrap { margin: 0; }
.plot { position: relative; height: 200px; margin-top: var(--space-6); }
.chart { display: block; width: 100%; height: 100%; overflow: visible; }
.chart rect { fill: var(--color-border-strong); }
.chart rect.up { fill: var(--color-accent); }
.chart rect.best { fill: var(--color-primary); }
.chart rect.gap { fill: var(--color-warning-soft); }
.chart .med { stroke: var(--color-text-secondary); stroke-width: 1.5; stroke-dasharray: 4 4; }
.lbl { position: absolute; font-size: var(--text-xs); line-height: 1.25; color: var(--color-text-secondary); white-space: nowrap; pointer-events: none; }
.lbl b { color: var(--color-heading); font-weight: var(--weight-bold); }
.best-lbl { transform: translate(-12px, -6px); }
.best-lbl b { font-size: var(--text-sm); color: var(--color-primary-text); }
.med-lbl { right: 0; transform: translateY(-4px); background: var(--color-surface); padding: 0 4px; border-radius: 4px; }
.gap-lbl { top: 30%; text-align: center; white-space: normal; color: var(--color-warning); font-weight: var(--weight-semibold); }
.gap-lbl b { display: block; color: var(--color-warning); font-size: var(--text-base); }
.months { position: relative; height: 20px; font-size: var(--text-xs); color: var(--color-text-muted); border-top: 1px solid var(--color-border-strong); }
.months span { position: absolute; top: 3px; }
details { margin-top: var(--space-3); font-size: var(--text-sm); color: var(--color-text-secondary); }
summary { cursor: pointer; color: var(--color-text-muted); width: fit-content; }
details p { margin-top: var(--space-2); }
/* top posts */
.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: calc(var(--space-2) * -1) 0 var(--space-4); padding: 0; list-style: none; }
.chips li { font-size: var(--text-sm); font-weight: var(--weight-semibold); padding: 2px var(--space-3); border-radius: var(--radius-full); background: var(--color-accent-soft); color: var(--color-link); }
ol.top { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-3); }
.tp { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-4); align-items: center; }
.bubble { display: grid; gap: var(--space-2); justify-items: start; background: var(--color-surface-2); border-radius: 14px 14px 14px 4px; padding: var(--space-3); color: var(--color-text); text-decoration: none; }
.bubble .tx { font-size: var(--text-sm); line-height: 1.4; }
.bubble .muted { color: var(--color-text-muted); font-style: italic; }
.m { display: grid; place-items: center; color: var(--color-on-solid); background: var(--color-accent); }
.m.round { width: 72px; height: 72px; border-radius: 50%; }
.m.video, .m.photo { width: 120px; height: 64px; border-radius: 8px; }
.m.photo { background: var(--color-border-strong); }
.foot { display: flex; gap: var(--space-3); width: 100%; font-size: var(--text-xs); color: var(--color-text-muted); }
.foot .kind { margin-right: auto; }
.foot .v { display: inline-flex; gap: 3px; align-items: center; color: var(--color-heading); font-weight: var(--weight-semibold); }
.vs { display: grid; gap: var(--space-1); }
.vs .x { font-size: var(--text-2xl); font-weight: var(--weight-extrabold); color: var(--color-heading); letter-spacing: -0.025em; line-height: 1; }
.track { position: relative; height: 10px; border-radius: var(--radius-full); background: var(--color-surface-2); }
.fill { position: absolute; inset: 0 auto 0 0; border-radius: var(--radius-full); background: var(--color-primary); }
.medtick { position: absolute; top: -4px; bottom: -4px; width: 2px; background: var(--color-text-secondary); }
.legend { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-3); justify-content: flex-end; }
.legend i { width: 2px; height: 12px; background: var(--color-text-secondary); display: inline-block; }
/* search */
.pair { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
.pair + .pair { margin-top: var(--space-5); padding-top: var(--space-5); border-top: 1px solid var(--color-border); }
.sbox { border: 1px solid var(--color-border-strong); border-radius: var(--radius-lg); background: var(--color-surface); box-shadow: var(--shadow-sm); overflow: hidden; }
.sinput { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3); border-bottom: 1px solid var(--color-border); color: var(--color-text-muted); }
.sinput span { color: var(--color-heading); }
.sinput span::after { content: ""; display: inline-block; width: 1px; height: 1.1em; vertical-align: text-bottom; margin-left: 1px; background: var(--color-heading); }
.sbox ul { list-style: none; margin: 0; padding: var(--space-1) 0; }
.sbox li { display: flex; align-items: center; gap: var(--space-2); padding: 6px var(--space-3); color: var(--color-text-muted); font-size: var(--text-sm); }
.sbox .sq { flex: 1; min-width: 0; color: var(--color-text); }
.sbox .sq b { color: var(--color-heading); }
.sbox .eng { font-size: 11px; color: var(--color-text-muted); white-space: nowrap; }
.blog .cap { font-size: var(--text-xs); color: var(--color-text-muted); text-transform: uppercase; letter-spacing: .04em; margin-bottom: var(--space-2); }
.blog .card { border: 1px solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-3); }
.blog .card a { font-weight: var(--weight-semibold); color: var(--color-heading); text-decoration: none; line-height: 1.35; }
.blog .card .v { display: flex; gap: 3px; align-items: center; font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-2); }
.miss { display: inline-flex; align-items: center; gap: var(--space-1); margin-top: var(--space-2); font-size: var(--text-sm); font-weight: var(--weight-semibold); color: var(--color-danger); }
/* steps */
ol.steps { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-3); }
.st { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-lg); }
.box { width: 20px; height: 20px; margin-top: 2px; border: 2px solid var(--color-border-strong); border-radius: 6px; }
.do { font-weight: var(--weight-semibold); color: var(--color-heading); }
.time { font-weight: var(--weight-normal); font-size: var(--text-sm); color: var(--color-text-muted); white-space: nowrap; }
.edit { display: grid; gap: var(--space-1); margin-top: var(--space-2); font-size: var(--text-base); line-height: 1.4; }
.edit del { color: var(--color-text-muted); text-decoration-color: var(--color-danger); }
.edit ins { text-decoration: none; color: var(--color-heading); background: var(--color-success-soft); border-radius: 6px; padding: 2px 6px; width: fit-content; }
.edit ins mark { background: transparent; color: var(--color-success); font-weight: var(--weight-semibold); padding: 0; }
.arrow { color: var(--color-text-muted); font-size: var(--text-sm); line-height: 1; }
.why { font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-2); }
/* locked block */
.cab { background: transparent; border-style: dashed; border-color: var(--color-border-strong); }
.cab h2 { display: flex; align-items: center; gap: var(--space-2); color: var(--color-text-secondary); }
.skel { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
.skel i { display: block; height: 48px; border-radius: var(--radius-md); background: var(--color-surface-2); }
.skel .bars { grid-column: 1 / -1; display: flex; align-items: flex-end; gap: 6px; height: 72px; }
.skel .bars i { flex: 1; height: auto; }
.skel .row { grid-column: 1 / -1; height: 14px; width: 70%; }
.cab .soon { margin-top: var(--space-4); font-size: var(--text-sm); color: var(--color-text-secondary); }
/* end */
.final { text-align: center; background: var(--color-surface); }
.final h2 { font-size: var(--text-2xl); margin-bottom: var(--space-4); }
.final .cta { justify-content: center; margin-top: 0; }
.sources { font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-6); }
.sources h2 { font-size: var(--text-sm); color: var(--color-text-secondary); margin: 0 0 var(--space-2); }
.sources ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 2px; }
footer { font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-6); text-align: center; }
@media (max-width: 639px) {
  main { padding-top: var(--space-4); }
  h1 { font-size: var(--text-3xl); }
  section { padding: var(--space-4); }
  .nums { gap: var(--space-2); }
  .nums li { padding: var(--space-2); }
  .nums b { font-size: var(--text-xl); }
  .nums span { font-size: var(--text-xs); }
  .nums .s { top: 2px; right: 2px; }
  .btn { width: 100%; height: 48px; }
  .plot { height: 160px; }
  .months .alt { display: none; }
  .gap-lbl { font-size: 10px; }
  .gap-lbl b { font-size: var(--text-sm); }
  .tp, .pair { grid-template-columns: minmax(0, 1fr); gap: var(--space-2); }
  .tp + .tp { margin-top: var(--space-2); }
  .skel { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skel i:nth-child(3) { display: none; }
}
@media (prefers-reduced-motion: reduce) { * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; } }
`

export function renderInsights(snap: Snapshot): string {
  const r = buildReport(snap)
  const read = dateRu(r.readAt)
  const src = (href: string, what: string) => `<a class="s" href="${esc(href)}" title="${esc(what)}" aria-label="${esc(`Источник: ${what}`)}">${icon.src}</a>`
  const tg = src(snap.telegram.source, "публичная лента канала, t.me/s")
  const headline =
    r.daysSince >= 21
      ? `<em>${r.daysSince} дней тишины.</em> Лучший пост года - ${formatHero(r.best)}: ${views(r.best.views!)}.`
      : `<em>Лучший пост года - ${formatHero(r.best)}.</em> ${views(r.best.views!)}, в ${times(r.ratio)} раза больше обычного.`
  const top = r.top.map((p) => postCard(p, r, snap.blog.posts.find((b) => b.tg_id === p.id)?.title)).join("\n")
  const shown = r.topics.filter((t) => t.blogTitle).slice(0, 2)
  const pairs = (shown.length ? shown : r.topics.slice(0, 2))
    .map((t) => {
      const blog = snap.blog.posts.find((b) => b.tg_id === t.post.id)
      const blogUrl = blog ? `${r.channel.blog}/${blog.slug}` : t.post.url
      const allMissing = t.queries.every((q) => !q.inTitle)
      return `<div class="pair">
<div class="sbox" role="img" aria-label="${esc(`Подсказки поиска на «${t.seed}»: ${t.queries.map((q) => q.text).join("; ")}`)}"><div class="sinput">${icon.search}<span>${esc(t.seed)}</span></div><ul>${t.queries.map((q) => suggestion(q, t.seed)).join("")}</ul></div>
<div class="blog"><p class="cap">${t.blogTitle ? "Заголовок в блоге" : "Пост в канале"}</p><div class="card"><a href="${esc(blogUrl)}">${esc(t.blogTitle ?? short(t.topic ?? clean(t.post.first_line), 80))}</a><div class="v">${icon.eye}${views(t.post.views!)} в Telegram</div></div>
${allMissing ? `<p class="miss">${icon.miss}слов из подсказок нет</p>` : ""}</div>
</div>`
    })
    .join("\n")
  const seeds = shown.map((t) => t.seed)

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Пример отчёта: аналитика, подсказки и следующие шаги</title>
<script>(function () { var t; try { t = new URLSearchParams(location.search).get("theme") || localStorage.getItem("seomeow-site-theme") } catch (e) {} if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t) })()</script>
<link rel="stylesheet" href="../../tokens.css">
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<p class="kicker"><span class="pill">Пример отчёта</span><span>канал <a href="${esc(r.channel.telegram)}">${esc(r.channel.name)}</a> · 12 месяцев · снимок от ${read}</span></p>
<h1>${headline}</h1>
<ul class="nums" id="numbers">
<li><b>${num(r.views)}</b><span>${viewsWord(r.views)} у ${r.posts.length} постов</span>${tg}</li>
<li><b>×${times(r.ratio)}</b><span>лучший пост к обычному (${num(r.median)})</span>${tg}</li>
<li><b>${r.daysSince} дней</b><span>без постов, последний ${dateRu(r.last.date, false)}</span>${tg}</li>
</ul>
<div class="cta"><a class="btn" href="${CONNECT}" data-connect>Подключить к своему каналу</a><a class="alt" href="#steps">3 шага для этого канала ↓</a></div>
</header>

<section aria-labelledby="h-chart"><h2 id="h-chart">С ${dateRu(r.last.date, false)} канал молчит</h2>${chart(r)}
<details><summary>Как считали</summary><p>Столбик - просмотры одного поста, посты по порядку выхода. Обычный пост - медиана: у половины постов за год просмотров меньше, у половины больше. Просмотры копятся со временем, у старых постов было больше дней.</p></details></section>

<section id="top" aria-labelledby="h-top"><h2 id="h-top">${esc(r.topHeading)}</h2>
${r.chips.length ? `<ul class="chips">${r.chips.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}
<ol class="top">${top}</ol>
<p class="legend"><i></i>обычный пост, ${num(r.median)}</p></section>

<section id="queries" aria-labelledby="h-q"><h2 id="h-q">${seeds.length ? "Эти слова ищут - в заголовках блога их нет" : "Что ищут по темам сильных постов"}</h2>${pairs}</section>

<section id="steps" aria-labelledby="h-steps"><h2 id="h-steps">Три правки, каждая около 15 минут</h2><ol class="steps">${r.steps.map(stepHtml).join("\n")}</ol></section>

<section class="cab" aria-labelledby="h-cab"><h2 id="h-cab">${icon.lock}Заходы из поиска и ИИ</h2>
<div class="skel" aria-hidden="true"><i></i><i></i><i></i><span class="bars">${[40, 65, 30, 80, 55, 70, 45, 90, 60, 35, 75, 50].map((h) => `<i style="height:${h}%"></i>`).join("")}</span><i class="row"></i></div>
<p class="soon">Появится после подключения: какие посты находят в поиске и в ИИ-ассистентах.</p></section>

<section class="final" aria-labelledby="h-final"><h2 id="h-final">Такой отчёт про твой канал</h2><div class="cta"><a class="btn" href="${CONNECT}" data-connect>Подключить к своему каналу</a></div></section>

<div class="sources" id="sources"><h2>Откуда цифры</h2><ul>${r.sources.map((s) => `<li><a href="${esc(s.url)}">${esc(s.name)}</a>: ${esc(s.what)}</li>`).join("")}<li>Снимок от ${read}, не обновляется.</li></ul></div>
<footer>SeoMeow · пример расширения «Аналитика, подсказки и следующие шаги» · <a href="../../#/ext/insights">Страница расширения</a></footer>
</main>
</body>
</html>
`
}

/** Writes demo/insights/index.html into the marketplace build. */
export function insightsDemoHtml(file = SNAPSHOT_FILE): string {
  return renderInsights(readInsightsSnapshot(file))
}
