/**
 * The vacancy site of one channel, as static files:
 *
 *   index.html                  the list: "Вакансии <канала>: N вакансий", search, filter chips (city,
 *                               format, experience, income, employment), sort and period, cards; from
 *                               1024px two columns, the chosen vacancy on the right (address ?v=<id>)
 *   vacancy/<id>/index.html     one vacancy: header, apply / save / share, the sections the post has,
 *                               the source post, where every field came from, similar vacancies,
 *                               JSON-LD JobPosting
 *   channel.<jpg|png|webp>      the channel photo, copied into the site (no requests to Telegram)
 *   sitemap.xml                 the list and the open vacancies
 *   llms.txt                    the open vacancies in one list for AI assistants (llmstxt.org)
 *   robots.txt                  points to the sitemap
 *   jobs.json                   every vacancy with its fields and their sources
 *
 * The layout follows the patterns job boards use (a list with filter chips, a two-pane view on
 * desktop, a vacancy page with the apply button on top), in the showcase's own design tokens
 * (site/tokens.css, docs/design-system.md), light and dark by prefers-color-scheme. Only what the
 * post says is shown: no view counts, no ratings, no "you match". No external scripts, fonts,
 * trackers or cookies; viewed and saved vacancies live in localStorage on the reader's device.
 * Without the inline script every open vacancy is listed and every card links to its page.
 * Links between pages are relative, so the site opens from disk, from `npm run serve` or from any
 * path on the owner's host; absolute URLs (canonical, sitemap, JSON-LD) use `publicBase`.
 *
 * Showcase (`showcase: true`, the marketplace demos built from saved copies of real channels): the
 * contacts in the posts are masked (src/redact.ts), every page has noindex, no JobPosting, no
 * sitemap.xml and robots.txt; an open vacancy says it was open on the date of the copy and has no
 * apply button (the button opens the source post); a closed or stale one shows neither the post text
 * nor the contact; jobs.json keeps only the fields the list shows.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { displayTitle, formatRu, salaryText } from "./jobs.js"
import { googleGaps, jobPath, jobPostingLd, jobUrl, ldScript, oneLine, type PortalInfo } from "./jsonld.js"
import { maskContacts, maskDeep } from "./redact.js"
import { stripEmoji } from "./text.js"
import type { Employment, Field, Job, Salary } from "./types.js"

export interface ChannelPhoto {
  bytes: Uint8Array
  ext: "jpg" | "png" | "webp"
}

export interface ChannelCard {
  kind: "blog" | "telegram"
  username?: string
  description?: string
  subscribers?: number
  /** https://t.me/<channel> */
  telegram?: string
}

export interface SiteInput extends PortalInfo {
  channel?: ChannelCard
  photo?: ChannelPhoto
  jobs: Job[]
  /** No model: the fields come from the rules and the descriptions are templates. */
  demo: boolean
  provider: string
  generatedAt: string
  /** A public demo from a saved copy: masked contacts, noindex, no apply, no JobPosting (see the top of the file). */
  showcase?: boolean
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!)
const trim = (s: string) => s.replace(/\/+$/, "")
const date = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
const num = (n: number) => n.toLocaleString("ru-RU").replace(/\s/g, " ")
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
/** 05.12.2026 */
const dmy = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
/** The apply button and the contact: an open vacancy with a contact, never in a showcase. */
const canApply = (j: Job, s: SiteInput) => !!j.apply && j.status === "open" && !s.showcase
const NDASH = "–"
const CONNECT_URL = "https://seomeow.com"

/** Russian plural: 1 вакансия, 2 вакансии, 5 вакансий. */
export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many
}

/** "Exec Select | Топ вакансии для руководителей" -> brand "Exec Select", tagline the rest. */
export function brandOf(name: string): { brand: string; tagline: string } {
  const clean = stripEmoji(name)
  const m = /^(.{2,40}?)\s+[|•·—–-]\s+(.+)$/u.exec(clean)
  return m ? { brand: m[1]!.trim(), tagline: m[2]!.trim() } : { brand: clean, tagline: "" }
}

const CURRENCY: Record<string, string> = { RUB: "₽", USD: "$", EUR: "€", KZT: "₸", GBP: "£" }
const PERIOD_RU = { HOUR: "за час", DAY: "за день", MONTH: "за месяц", YEAR: "за год" } as const

/** The salary as job boards write it: "от 380 000 ₽ за месяц"; null without a currency. */
export function salaryHH(s: Salary): string | null {
  if (!s.currency) return null
  const cur = CURRENCY[s.currency] ?? s.currency
  const range =
    s.min !== undefined && s.max !== undefined && s.min !== s.max
      ? `${num(s.min)} ${NDASH} ${num(s.max)}`
      : s.min !== undefined && s.max !== undefined
        ? num(s.min)
        : s.min !== undefined
          ? `от ${num(s.min)}`
          : `до ${num(s.max!)}`
  return `${range} ${cur} ${PERIOD_RU[s.period]}`
}

const taxNote = (s: Salary) => (s.gross === true ? "до вычета налогов" : s.gross === false ? "на руки" : "")

/** What the card and the page show for pay: the numbers, "по договорённости" when the post says so, else nothing. */
function payOf(j: Job): { text: string; note: string } | null {
  const s = j.salary?.value
  const t = s ? salaryHH(s) : null
  if (t) return { text: t, note: taxNote(s!) }
  if (j.salary_note) return { text: "з/п по договорённости", note: "" }
  return null
}

/** "сегодня", "вчера", "3 дня назад", "2 недели назад", "5 месяцев назад". The page script recounts it on open. */
export function relDate(iso: string, now: Date): string {
  const d = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000))
  if (d === 0) return "сегодня"
  if (d === 1) return "вчера"
  if (d < 7) return `${d} ${plural(d, "день", "дня", "дней")} назад`
  if (d < 30) {
    const w = Math.floor(d / 7)
    return `${w} ${plural(w, "неделю", "недели", "недель")} назад`
  }
  if (d < 365) {
    const m = Math.floor(d / 30)
    return `${m} ${plural(m, "месяц", "месяца", "месяцев")} назад`
  }
  return "больше года назад"
}

const EMPLOYMENT_RU: Record<Employment, string> = { FULL_TIME: "полная занятость", PART_TIME: "частичная занятость", CONTRACTOR: "проектная работа", INTERN: "стажировка", TEMPORARY: "временная работа" }
const COUNTRY_RU: Record<string, string> = { RU: "Россия", KZ: "Казахстан", BY: "Беларусь", AE: "ОАЭ", GE: "Грузия", AM: "Армения", UZ: "Узбекистан", CY: "Кипр", RS: "Сербия", TR: "Турция" }
const countryRu = (cc: string) => COUNTRY_RU[cc] ?? cc

/** Experience buckets, from the years the post asks for. */
const EXP_BUCKETS = [
  { id: "0", label: "Без опыта", test: (y: number) => y === 0 },
  { id: "1", label: "От 1 года до 3 лет", test: (y: number) => y >= 1 && y < 3 },
  { id: "3", label: "От 3 до 6 лет", test: (y: number) => y >= 3 && y < 6 },
  { id: "6", label: "Более 6 лет", test: (y: number) => y >= 6 },
]
const expBucket = (j: Job) => (j.experience ? (EXP_BUCKETS.find((b) => b.test(j.experience!.value))?.id ?? "") : "")
export const expLabel = (y: number) => (y === 0 ? "Без опыта" : `Опыт от ${y} ${plural(y, "года", "лет", "лет")}`)

const orgOf = (j: Job) => j.company?.value ?? (j.employer_note ? cap(j.employer_note.value) : "")
const placeOf = (j: Job) => j.city?.value ?? (j.format?.value === "REMOTE" && j.country ? countryRu(j.country.value) : "")

const ICON = {
  case: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7.5" width="18" height="12" rx="2"/><path d="M8.5 7.5V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.5M3 12.5h18"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  tg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 4 3 11l6 2.2M21 4l-3 16-9-6.8M21 4 9 13.2V19l3.2-3.6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4.5L5 21V4.5a1 1 0 0 1 1-1z"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
}

/** The company's square avatar: its first letter on one of four token colours, a briefcase without a name. */
function logo(j: Job): string {
  const name = j.company?.value
  if (!name) return `<span class="logo c-none" aria-hidden="true">${ICON.case}</span>`
  let h = 0
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  const letter = (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? "?").toUpperCase()
  return `<span class="logo c${h % 4}" aria-hidden="true">${esc(letter)}</span>`
}

/** Values from site/tokens.css (light, then dark). */
const STYLE = `:root{--bg:#ffffff;--bg-subtle:#f8f8f8;--surface:#ffffff;--surface-2:#f5f5f5;--border:#e5e7eb;--border-strong:#d1d5dc;--heading:#020618;--text:#18181b;--text-2:#52525b;--muted:#71717a;--primary:#422ad5;--primary-hover:#3a25bb;--on-primary:#e0e7ff;--primary-text:#422ad5;--primary-soft:rgba(66,42,213,.08);--link:#2563eb;--accent:#2563eb;--accent-soft:rgba(59,130,246,.1);--success:#166534;--success-soft:#dcfce7;--warning:#854d0e;--warning-soft:#fef3c7;--focus:#422ad5;--font:"Inter",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;--r-md:8px;--r-lg:12px;--r-xl:16px;--r-2xl:24px;--shadow-sm:0 1px 3px 0 rgba(0,0,0,.1),0 1px 2px -1px rgba(0,0,0,.1);--shadow-lg:0 10px 15px -3px rgba(0,0,0,.1),0 4px 6px -4px rgba(0,0,0,.1);--shadow-primary:0 3px 2px -2px rgba(66,42,213,.3),0 4px 3px -2px rgba(66,42,213,.3);--ease:cubic-bezier(.4,0,.2,1);color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#000000;--bg-subtle:#0a0a0a;--surface:#171717;--surface-2:#262626;--border:rgba(255,255,255,.1);--border-strong:rgba(255,255,255,.18);--heading:#fafafa;--text:#e5e5e5;--text-2:#d4d4d4;--muted:#a1a1a1;--primary:#605dff;--primary-hover:#5552e6;--on-primary:#ffffff;--primary-text:#a5b4fc;--primary-soft:rgba(96,93,255,.16);--link:#93c5fd;--accent:#93c5fd;--accent-soft:rgba(96,165,250,.12);--success:#4ade80;--success-soft:rgba(74,222,128,.12);--warning:#fbbf24;--warning-soft:rgba(251,191,36,.12);--focus:#a5b4fc;--shadow-sm:none;--shadow-lg:0 10px 15px -3px rgba(0,0,0,.6);--shadow-primary:none;color-scheme:dark}}
*{box-sizing:border-box}[hidden]{display:none!important}html{-webkit-text-size-adjust:100%}body{margin:0;font:16px/1.5 var(--font);color:var(--text);background:var(--bg-subtle);-webkit-font-smoothing:antialiased}
a{color:var(--link)}svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
button{font:inherit;color:inherit}
a:focus-visible,button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
h1,h2,h3{color:var(--heading);letter-spacing:-.02em;margin:0}
.wrap{max-width:1200px;margin:0 auto;padding:0 20px}
.top{position:sticky;top:0;z-index:20;background:var(--bg);border-bottom:1px solid var(--border)}
.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;height:60px}
.brand{display:flex;align-items:center;gap:10px;color:var(--heading);text-decoration:none;font-weight:700;min-width:0}.brand span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ava{width:32px;height:32px;border-radius:50%;object-fit:cover;flex:none;background:var(--primary);color:var(--on-primary);display:inline-grid;place-items:center;font-weight:800;font-size:.875rem}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 16px;border-radius:var(--r-md);font:600 .875rem/1 var(--font);text-decoration:none;border:1px solid transparent;cursor:pointer;transition:background-color 200ms var(--ease),border-color 200ms var(--ease),color 200ms var(--ease);white-space:nowrap;background:none}
.btn.primary{background:var(--primary);color:var(--on-primary);box-shadow:var(--shadow-primary)}.btn.primary:hover{background:var(--primary-hover)}
.btn.ghost{background:var(--surface);color:var(--heading);border-color:var(--border-strong)}.btn.ghost:hover{border-color:var(--muted)}
.btn.ghost[aria-pressed="true"]{color:var(--primary-text);border-color:var(--primary-text);background:var(--primary-soft)}.btn.ghost[aria-pressed="true"] svg{fill:currentColor}
.btn.lg{height:48px;padding:0 22px;font-size:1rem}.btn.sm{height:34px;padding:0 14px;font-size:.8125rem}
.head{padding:28px 0 8px}.head h1{font-size:clamp(1.5rem,3.4vw,2.25rem);line-height:1.15;font-weight:800}
.head .sub{margin:8px 0 0;color:var(--text-2);font-size:.9375rem;max-width:780px}
.search{position:relative;margin:20px 0 12px}.search svg{position:absolute;left:16px;top:15px;width:20px;height:20px;color:var(--muted)}
.search input{height:50px;width:100%;border:1px solid var(--border-strong);border-radius:var(--r-lg);background:var(--surface);color:var(--text);padding:0 16px 0 46px;font:inherit;font-size:1rem;box-shadow:var(--shadow-sm)}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 4px;padding:0;list-style:none}
.chip{position:relative}.chip>details>summary,.chip>button.tog{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border:1px solid var(--border-strong);border-radius:999px;background:var(--surface);color:var(--heading);font-size:.875rem;font-weight:500;cursor:pointer;list-style:none;white-space:nowrap;user-select:none}
.chip summary::-webkit-details-marker{display:none}.chip summary svg{width:16px;height:16px;color:var(--muted)}
.chip summary:hover,.chip button.tog:hover{border-color:var(--muted)}
.chip.on>details>summary,.chip>button.tog[aria-pressed="true"]{background:var(--primary);border-color:var(--primary);color:var(--on-primary)}.chip.on summary{padding-right:38px}.chip.on summary svg{display:none}
.chip .x{position:absolute;right:4px;top:4px;width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:var(--on-primary);display:none;place-items:center;cursor:pointer}.chip.on .x{display:grid}.chip .x:hover{background:rgba(255,255,255,.18)}.chip .x svg{width:16px;height:16px}
.menu{position:absolute;z-index:30;top:42px;left:0;min-width:240px;max-height:340px;overflow:auto;padding:6px;background:var(--surface);border:1px solid var(--border);border-radius:var(--r-xl);box-shadow:var(--shadow-lg)}
.menu button{display:flex;width:100%;justify-content:space-between;gap:16px;padding:10px 12px;border:0;border-radius:var(--r-md);background:none;text-align:left;font-size:.9375rem;cursor:pointer;color:var(--text)}.menu button:hover,.menu button[aria-checked="true"]{background:var(--surface-2)}.menu button[aria-checked="true"]{color:var(--primary-text);font-weight:600}.menu small{color:var(--muted);font-size:.8125rem}
.menu .mt{display:none}
.tools{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;margin:16px 0 12px;font-size:.875rem;color:var(--muted)}
.tools .sel{display:flex;gap:8px;flex-wrap:wrap}.tools label{display:inline-flex;align-items:center;gap:6px}
.tools select{height:34px;border:1px solid var(--border-strong);border-radius:var(--r-md);background:var(--surface);color:var(--heading);padding:0 10px;font:inherit;font-size:.875rem;font-weight:500}
.layout{display:block;padding-bottom:48px}
ul.jobs{list-style:none;padding:0;margin:0;display:grid;gap:12px}
.card{position:relative;display:grid;grid-template-columns:48px minmax(0,1fr);gap:14px;padding:18px 20px;background:var(--surface);border:1px solid var(--border);border-radius:var(--r-xl);transition:box-shadow 200ms var(--ease),border-color 200ms var(--ease)}
.card:hover{box-shadow:var(--shadow-lg)}.card[aria-current="true"]{border-color:var(--primary-text);box-shadow:inset 3px 0 0 var(--primary-text)}
.logo{width:48px;height:48px;border-radius:var(--r-lg);display:grid;place-items:center;font-weight:800;font-size:1.25rem;flex:none}
.logo.c0{background:var(--accent-soft);color:var(--accent)}.logo.c1{background:var(--primary-soft);color:var(--primary-text)}.logo.c2{background:var(--success-soft);color:var(--success)}.logo.c3{background:var(--warning-soft);color:var(--warning)}.logo.c-none{background:var(--surface-2);color:var(--muted)}.logo.c-none svg{width:22px;height:22px}
.card h3{font-size:1.0625rem;line-height:1.35;font-weight:700}.card h3 a{color:var(--heading);text-decoration:none}.card h3 a::after{content:"";position:absolute;inset:0;border-radius:inherit}.card:hover h3 a{color:var(--primary-text);text-decoration:underline;text-underline-offset:3px}
.card.seen h3 a{color:var(--muted);font-weight:600}.seen-mark{display:none;font-size:.75rem;color:var(--muted);font-weight:500}.card.seen .seen-mark{display:inline}
.org{margin:4px 0 0;color:var(--text);font-size:.9375rem}.loc{margin:2px 0 0;color:var(--text-2);font-size:.875rem}
.pay{margin:10px 0 0;font-size:1.25rem;line-height:1.3;font-weight:700;color:var(--heading)}.pay small{display:block;font-size:.8125rem;font-weight:400;color:var(--muted)}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0;padding:0;list-style:none}.tags li{display:inline-flex;align-items:center;height:26px;padding:0 10px;border-radius:999px;background:var(--surface-2);color:var(--text-2);font-size:.8125rem;font-weight:500}
.tags li.off{background:var(--warning-soft);color:var(--warning)}
.cfoot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px}.cfoot time{color:var(--muted);font-size:.8125rem}.cfoot .btn{position:relative;z-index:1}
.empty{padding:40px;text-align:center;color:var(--muted);border:1px dashed var(--border-strong);border-radius:var(--r-xl)}
.pane{display:none}
.more{display:flex;margin:16px auto 0}.note{background:var(--warning-soft);color:var(--warning);border-radius:var(--r-lg);padding:12px 16px;font-size:.875rem;margin:16px 0}
.crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:20px 0 12px;padding:0;list-style:none;font-size:.875rem;color:var(--muted)}.crumbs a{color:var(--text-2);text-decoration:none}.crumbs a:hover{color:var(--heading);text-decoration:underline}.crumbs svg{width:14px;height:14px}.crumbs li:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60vw}
.detail{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-2xl);padding:28px}
.dco{display:flex;align-items:center;gap:12px;color:var(--text);font-size:.9375rem;font-weight:500}.dco .logo{width:44px;height:44px;font-size:1.125rem}
.detail h1{font-size:clamp(1.625rem,3.2vw,2.25rem);line-height:1.15;font-weight:800;margin:16px 0 8px}
.meta{margin:0;color:var(--text-2);font-size:.9375rem}.meta a{color:var(--link)}
.detail .pay{font-size:1.5rem;margin-top:16px}
.acts{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0 4px}.acts .hint{flex-basis:100%;margin:2px 0 0;color:var(--muted);font-size:.8125rem;overflow-wrap:anywhere}
.toast{min-height:1.25em;margin:4px 0 0;color:var(--success);font-size:.8125rem}
.sec{border-top:1px solid var(--border);margin-top:24px;padding-top:24px}.sec h2{font-size:1.25rem;margin:0 0 12px}
.sec p{margin:0 0 12px;line-height:1.65}.sec p:last-child{margin-bottom:0}.sec ul{margin:0;padding-left:20px;line-height:1.65}.sec li{margin:0 0 6px}
blockquote{margin:0 0 12px;padding:14px 16px;border-left:3px solid var(--border-strong);background:var(--surface-2);border-radius:0 var(--r-lg) var(--r-lg) 0;white-space:pre-line;font-size:.875rem;line-height:1.6;color:var(--text-2);max-height:420px;overflow:auto}
details.prov{margin-top:12px;border:1px solid var(--border);border-radius:var(--r-lg)}details.prov summary{cursor:pointer;padding:10px 14px;font-size:.875rem;font-weight:600;color:var(--text-2)}details.prov>div{padding:0 14px 14px;overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:.8125rem}th,td{text-align:left;vertical-align:top;border-top:1px solid var(--border);padding:8px 8px 8px 0}th{color:var(--muted);font-weight:600}
.muted{color:var(--muted);font-size:.875rem}
.sim{list-style:none;margin:0;padding:0;display:grid;gap:10px}.sim li{position:relative;display:grid;grid-template-columns:40px minmax(0,1fr);gap:12px;padding:12px;border:1px solid var(--border);border-radius:var(--r-lg)}.sim li:hover{border-color:var(--border-strong)}
.sim .logo{width:40px;height:40px;font-size:1rem;border-radius:var(--r-md)}.sim a{color:var(--heading);font-weight:600;text-decoration:none}.sim a::after{content:"";position:absolute;inset:0}.sim a:hover{text-decoration:underline}.sim p{margin:2px 0 0;font-size:.8125rem;color:var(--text-2)}
.chan{display:flex;align-items:center;gap:12px;margin:16px 0 0;padding:16px 20px;background:var(--surface);border:1px solid var(--border);border-radius:var(--r-xl)}.chan p{margin:0}.chan b{color:var(--heading)}.chan .btn{margin-left:auto}
.mbar{display:none}
.foot{border-top:1px solid var(--border);background:var(--bg);color:var(--muted);font-size:.8125rem}.foot .wrap{padding-top:20px;padding-bottom:28px;display:grid;gap:6px}.foot p{margin:0}.foot a{color:var(--text-2)}
@media (min-width:1024px){
.layout.two{display:grid;grid-template-columns:minmax(0,440px) minmax(0,1fr);gap:20px;align-items:start}
.two .card{grid-template-columns:44px minmax(0,1fr);padding:16px}.two .logo{width:44px;height:44px}.two .pay{font-size:1.0625rem;margin-top:8px}
.two .pane{display:block;position:sticky;top:76px;max-height:calc(100vh - 92px);overflow:auto;border-radius:var(--r-2xl)}
.pane[aria-busy="true"]{opacity:.6}
}
@media (max-width:1023px){.mbar{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:20;gap:8px;padding:10px 16px calc(10px + env(safe-area-inset-bottom));background:var(--bg);border-top:1px solid var(--border)}.mbar .btn{flex:1}.mbar .btn.ghost{flex:0 0 auto}body.has-mbar{padding-bottom:72px}}
@media (max-width:640px){.wrap{padding:0 16px}.chips{flex-wrap:nowrap;overflow-x:auto;margin:0 -16px 4px;padding:0 16px 4px;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}
.menu{position:fixed;top:auto;left:0;right:0;bottom:0;max-height:70vh;border-radius:var(--r-2xl) var(--r-2xl) 0 0;padding:8px 12px calc(16px + env(safe-area-inset-bottom))}.menu .mt{display:block;margin:6px 4px 8px;font-weight:700;color:var(--heading)}
.top .btn span{display:none}.top .btn{padding:0 12px}.card{padding:16px;grid-template-columns:40px minmax(0,1fr);gap:12px}.logo{width:40px;height:40px;font-size:1.0625rem}.pay{font-size:1.125rem}
.detail{padding:20px;border-radius:var(--r-xl)}.acts .btn{flex:1}.acts .btn.ghost span{display:none}.acts .btn.ghost{flex:0 0 48px;padding:0}.chan .btn{display:none}.tools{font-size:.8125rem}.tools .sel{width:100%;flex-wrap:nowrap}.tools .sel label{flex:1}.tools .sel label span{display:none}.tools select{width:100%}.mbar .btn.ghost span{display:none}.mbar .btn.ghost{width:48px;padding:0}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`

const STATUS_RU = { open: "Открыта", closed: "Закрыта", stale: "Устарела" } as const

function photoName(s: SiteInput): string | null {
  return s.photo ? `channel.${s.photo.ext}` : null
}

function avatar(s: SiteInput, root: string): string {
  const p = photoName(s)
  const { brand } = brandOf(s.channelName)
  return p ? `<img class="ava" src="${root}${p}" alt="" width="32" height="32">` : `<span class="ava" aria-hidden="true">${esc(brand.charAt(0).toUpperCase())}</span>`
}

/** The key the page script keeps viewed and saved vacancies under (per channel). */
const storeKey = (s: SiteInput) => `seomeow-jobs:${s.channel?.username ?? brandOf(s.channelName).brand}`

function head(title: string, description: string, canonical: string, extra = "", noindex = false, image?: string): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description.slice(0, 300))}">
${noindex ? '<meta name="robots" content="noindex">\n' : ""}<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description.slice(0, 300))}">
<meta property="og:url" content="${esc(canonical)}">
${image ? `<meta property="og:image" content="${esc(image)}">\n` : ""}<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
${extra}<style>${STYLE}</style>
</head>
`
}

function topBar(s: SiteInput, root: string): string {
  const { brand } = brandOf(s.channelName)
  const tg = s.channel?.telegram
  return `<header class="top"><div class="wrap">
<a class="brand" href="${root}">${avatar(s, root)}<span>${esc(brand)}</span></a>
<a class="btn ghost" href="${esc(tg ?? s.blog)}" rel="noopener">${tg ? ICON.tg : ICON.out}<span>${tg ? "Канал в Telegram" : "Блог канала"}</span></a>
</div></header>
`
}

function footer(s: SiteInput, root: string): string {
  const src = s.channel?.kind === "telegram" ? "Telegram-канала" : "канала"
  const demo = s.showcase
    ? `<p data-demo>Демо на дату снимка ${dmy(s.generatedAt)}: сайт собран из сохранённой копии публичной ленты канала, контакты из постов скрыты. Актуальность вакансии и контакт смотрите в исходном посте.</p>\n`
    : s.demo
    ? `<p data-demo>Описания собраны из полей поста по шаблону, без нейросети (демо). Каждая вакансия ведёт на исходный пост; чего нет в посте, того нет и здесь.</p>\n`
    : `<p>Описания переписаны моделью; числа, ссылки и имена сверены с постом. Каждая вакансия ведёт на исходный пост.</p>\n`
  return `<footer class="foot"><div class="wrap">
<p>Сайт вакансий собран SeoMeow из ${src} <a href="${esc(s.channel?.telegram ?? s.blog)}" rel="noopener">${esc(brandOf(s.channelName).brand)}</a> · <a href="${CONNECT_URL}" rel="noopener">Подключить свой канал</a></p>
${demo}<p>Обновлено ${date(s.generatedAt)} · ${s.showcase ? "" : `<a href="${root}sitemap.xml">sitemap.xml</a> · `}<a href="${root}llms.txt">llms.txt</a> · <a href="${root}jobs.json">jobs.json</a></p>
</div></footer>
`
}

function sortJobs(jobs: Job[]): Job[] {
  const rank = { open: 0, stale: 1, closed: 2 } as const
  return [...jobs].sort((a, b) => rank[a.status] - rank[b.status] || b.posted_at.value.localeCompare(a.posted_at.value) || a.id.localeCompare(b.id))
}

/** Salary for the income filter and the sort: the top of the range, only with a currency. */
const salaryTop = (j: Job) => {
  const s = j.salary?.value
  return s?.currency ? String(s.max ?? s.min ?? "") : ""
}

function cardTags(j: Job, s: SiteInput): string {
  const t = [j.experience ? expLabel(j.experience.value) : "", j.format ? cap(formatRu(j.format.value)) : "", j.employment ? cap(EMPLOYMENT_RU[j.employment.value]) : ""].filter(Boolean)
  const off = j.status !== "open" ? `<li class="off">${STATUS_RU[j.status]}</li>` : s.showcase ? `<li class="off">Открыта на ${dmy(s.generatedAt)}</li>` : ""
  return t.length || off ? `<ul class="tags">${t.map((x) => `<li>${esc(x)}</li>`).join("")}${off}</ul>` : ""
}

const cardTitle = (j: Job) => {
  const t = displayTitle(j)
  return t.length > 110 ? `${t.slice(0, 107).replace(/\s+\S*$/, "")}...` : t
}

function card(j: Job, s: SiteInput, now: Date, showAll: boolean): string {
  const pay = payOf(j)
  const org = orgOf(j)
  const place = placeOf(j)
  const search = [displayTitle(j), org, j.city?.value ?? ""].join(" ").toLowerCase()
  const apply =
    canApply(j, s)
      ? `<a class="btn primary sm" href="${esc(j.apply!.value.href)}" rel="noopener nofollow">Откликнуться</a>`
      : `<a class="btn ghost sm" href="${esc(j.post.url)}" rel="noopener">${s.channel?.kind === "telegram" ? "Пост в Telegram" : "Исходный пост"}</a>`
  const attrs = [
    `data-job="${esc(j.id)}"`,
    `data-status="${j.status}"`,
    `data-city="${esc(j.city?.value ?? "")}"`,
    `data-format="${j.format?.value ?? ""}"`,
    `data-exp="${expBucket(j)}"`,
    `data-employment="${j.employment?.value ?? ""}"`,
    `data-salary="${salaryTop(j)}"`,
    `data-currency="${esc(j.salary?.value.currency ?? "")}"`,
    `data-posted="${esc(j.posted_at.value)}"`,
    `data-year="${esc(j.posted_at.value.slice(0, 4))}"`,
    `data-tags="${esc(j.tags.join("|"))}"`,
    `data-q="${esc(search)}"`,
  ].join(" ")
  return `<li class="card" ${attrs}${j.status === "open" || showAll ? "" : " hidden"}>
${logo(j)}<div>
<h3><a href="${esc(jobPath(j.id))}" data-id="${esc(j.id)}">${esc(cardTitle(j))}</a> <span class="seen-mark">просмотрено</span></h3>
${org ? `<p class="org">${esc(org)}</p>` : ""}${place ? `<p class="loc">${esc(place)}</p>` : ""}
${pay ? `<p class="pay">${esc(pay.text)}${pay.note ? `<small>${esc(pay.note)}</small>` : ""}</p>` : ""}${cardTags(j, s)}
<div class="cfoot"><time datetime="${esc(j.posted_at.value)}" data-rel>${esc(relDate(j.posted_at.value, now))}</time>${apply}</div>
</div>
</li>`
}

/** One filter chip with a menu: options with their counts; hidden when no vacancy has the field. */
function chip(name: string, label: string, options: { value: string; label: string; count: number }[]): string {
  const opts = options.filter((o) => o.count > 0)
  if (!opts.length) return ""
  return `<li class="chip" data-chip="${name}" data-label="${esc(label)}"><details><summary><span>${esc(label)}</span>${ICON.down}</summary>
<div class="menu" role="menu"><p class="mt">${esc(label)}</p>${opts.map((o) => `<button type="button" role="menuitemradio" aria-checked="false" data-value="${esc(o.value)}"><span>${esc(o.label)}</span><small>${o.count}</small></button>`).join("")}</div></details>
<button type="button" class="x" aria-label="Сбросить: ${esc(label)}">${ICON.x}</button></li>`
}

const INCOME_STEPS = [50_000, 100_000, 150_000, 200_000, 300_000, 500_000]

/** Shared by both pages: viewed and saved vacancies in localStorage, relative dates, save and share buttons. */
const COMMON_SCRIPT = `var KEY=document.body.dataset.store;
function load(k){try{return JSON.parse(localStorage.getItem(KEY+":"+k)||"[]")}catch(e){return[]}}
function store(k,v){try{localStorage.setItem(KEY+":"+k,JSON.stringify(v.slice(-500)))}catch(e){}}
function has(k,id){return load(k).indexOf(id)>=0}
function add(k,id){var a=load(k);if(a.indexOf(id)<0){a.push(id);store(k,a)}}
function toggle(k,id){var a=load(k),i=a.indexOf(id);if(i<0)a.push(id);else a.splice(i,1);store(k,a);return i<0}
function plural(n,a,b,c){var x=n%10,y=n%100;return x==1&&y!=11?a:x>=2&&x<=4&&(y<12||y>14)?b:c}
function rel(iso){var d=Math.max(0,Math.floor((Date.now()-Date.parse(iso))/864e5));if(d==0)return"сегодня";if(d==1)return"вчера";if(d<7)return d+" "+plural(d,"день","дня","дней")+" назад";if(d<30){var w=Math.floor(d/7);return w+" "+plural(w,"неделю","недели","недель")+" назад"}if(d<365){var m=Math.floor(d/30);return m+" "+plural(m,"месяц","месяца","месяцев")+" назад"}return"больше года назад"}
function rels(root){[].forEach.call(root.querySelectorAll("[data-rel]"),function(t){t.textContent=(t.dataset.prefix||"")+rel(t.getAttribute("datetime"))})}
function setSave(b,on){b.setAttribute("aria-pressed",on?"true":"false");b.querySelector("span").textContent=on?"Сохранено":"Сохранить"}
function initDetail(root){var d=root.querySelector("[data-detail]");if(!d)return;var id=d.dataset.detail;add("seen",id);rels(root);[].forEach.call(document.querySelectorAll("[data-save]"),function(b){setSave(b,has("saved",b.dataset.save))})}
document.addEventListener("click",function(e){var b=e.target.closest("[data-save]");if(b){var on=toggle("saved",b.dataset.save);[].forEach.call(document.querySelectorAll("[data-save]"),function(x){if(x.dataset.save===b.dataset.save)setSave(x,on)});if(window.onSaved)window.onSaved();return}
var s=e.target.closest("[data-share]");if(s){var url=new URL(s.dataset.share,location.href).href,t=s.closest("[data-detail]").querySelector("[data-toast]");var say=function(m){if(t)t.textContent=m};if(navigator.clipboard)navigator.clipboard.writeText(url).then(function(){say("Ссылка скопирована")},function(){say(url)});else say(url)}});`

const INDEX_SCRIPT = `(function(){${COMMON_SCRIPT}
var f=document.querySelector("[data-filters]"),list=document.querySelector("[data-list]"),items=[].slice.call(list.children),pane=document.querySelector("[data-pane]"),layout=document.querySelector("[data-layout]"),count=document.querySelector("[data-count]"),empty=document.querySelector("[data-empty]");
var PAGE=30,limit=PAGE,sorted="";var state={},closed=document.querySelector("[data-closed]"),savedChip=document.querySelector("[data-saved]"),savedOnly=false,byId=Object.create(null);
items.forEach(function(li){byId[li.dataset.job]=li});
var wideQ=window.matchMedia("(min-width:1024px)");function wide(){return wideQ.matches&&!!window.fetch&&location.protocol!=="file:"}
function word(n){return plural(n,"вакансия","вакансии","вакансий")}
function marks(){var seen=load("seen");items.forEach(function(li){li.classList.toggle("seen",seen.indexOf(li.dataset.job)>=0&&li.getAttribute("aria-current")!=="true")});var n=load("saved").filter(function(id){return byId[id]}).length;savedChip.hidden=!n&&!savedOnly;savedChip.querySelector("[data-saved-n]").textContent=n?"("+n+")":""}
window.onSaved=function(){marks();if(savedOnly)apply()};
function apply(more){if(!more)limit=PAGE;var q=f.q.value.trim().toLowerCase(),per=Number(f.period.value)||0,old=(closed?closed.getAttribute("aria-pressed")==="true":true)||!!state.year,saved=load("saved"),n=0,shown=0;
var bySalary=f.sort.value==="salary",rank={open:0,stale:1,closed:2};if(sorted!==f.sort.value){sorted=f.sort.value;items.sort(function(a,b){return rank[a.dataset.status]-rank[b.dataset.status]||(bySalary?(Number(b.dataset.salary)||0)-(Number(a.dataset.salary)||0):0)||b.dataset.posted.localeCompare(a.dataset.posted)});var frag=document.createDocumentFragment();items.forEach(function(li){frag.appendChild(li)});list.appendChild(frag)}
items.forEach(function(li){var d=li.dataset,ok=(old||d.status==="open")&&(!state.year||d.year===state.year)&&(!q||d.q.indexOf(q)>=0)&&(!state.city||d.city===state.city)&&(!state.format||d.format===state.format)&&(!state.exp||d.exp===state.exp)&&(!state.employment||d.employment===state.employment)&&(!state.income||(Number(d.salary)>0&&(state.income==="any"||Number(d.salary)>=Number(state.income))))&&(!per||Date.now()-Date.parse(d.posted)<=per*864e5)&&(!savedOnly||saved.indexOf(d.job)>=0);if(ok)n++;var vis=ok&&(shown<limit||li.getAttribute("aria-current")==="true");if(vis)shown++;li.hidden=!vis});
count.textContent="Найдено "+n+" "+word(n);empty.hidden=n>0;var rest=n-shown;moreBtn.hidden=rest<=0;moreBtn.textContent="Показать ещё "+Math.min(PAGE,rest)+" из "+rest;
if(wide()){var cur=list.querySelector('[aria-current="true"]');if(!cur||cur.hidden){var first=[].filter.call(list.children,function(li){return!li.hidden})[0];if(first)open(first.dataset.job,false);else pane.innerHTML=""}}}
[].forEach.call(document.querySelectorAll("[data-chip]"),function(c){var name=c.dataset.chip,det=c.querySelector("details"),sum=c.querySelector("summary span");
det.addEventListener("toggle",function(){if(det.open)[].forEach.call(document.querySelectorAll(".chip details[open]"),function(o){if(o!==det)o.open=false})});
c.querySelector(".menu").addEventListener("click",function(e){var b=e.target.closest("button");if(!b)return;state[name]=b.dataset.value;[].forEach.call(c.querySelectorAll(".menu button"),function(x){x.setAttribute("aria-checked",x===b?"true":"false")});sum.textContent=b.querySelector("span").textContent;c.classList.add("on");det.open=false;apply()});
c.querySelector(".x").addEventListener("click",function(){delete state[name];sum.textContent=c.dataset.label;c.classList.remove("on");[].forEach.call(c.querySelectorAll(".menu button"),function(x){x.setAttribute("aria-checked","false")});apply()})});
document.addEventListener("click",function(e){if(!e.target.closest(".chip"))[].forEach.call(document.querySelectorAll(".chip details[open]"),function(o){o.open=false})});
document.addEventListener("keydown",function(e){if(e.key==="Escape")[].forEach.call(document.querySelectorAll(".chip details[open]"),function(o){o.open=false})});
if(closed)closed.addEventListener("click",function(){closed.setAttribute("aria-pressed",closed.getAttribute("aria-pressed")!=="true"?"true":"false");apply()});
savedChip.querySelector("button").addEventListener("click",function(){savedOnly=!savedOnly;this.setAttribute("aria-pressed",savedOnly?"true":"false");marks();apply()});
f.addEventListener("input",function(){apply()});f.addEventListener("change",function(){apply()});
var moreBtn=document.querySelector("[data-more]");moreBtn.addEventListener("click",function(){limit+=PAGE;apply(true)});
function open(id,push){var li=byId[id];if(!li)return;var href=li.querySelector("h3 a").getAttribute("href");
if(!wide()){location.href=href;return}
items.forEach(function(x){x.removeAttribute("aria-current")});li.setAttribute("aria-current","true");pane.setAttribute("aria-busy","true");
fetch(href).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){var doc=new DOMParser().parseFromString(t.split("../../").join("./"),"text/html"),d=doc.querySelector("[data-detail]");if(!d)throw 0;pane.innerHTML="";pane.appendChild(document.importNode(d,true));pane.scrollTop=0;pane.removeAttribute("aria-busy");initDetail(pane);marks()}).catch(function(){location.href=href});
if(push)history.pushState({v:id},"","?v="+encodeURIComponent(id))}
document.addEventListener("click",function(e){var a=e.target.closest("a[data-id]");if(!a||!wide()||e.metaKey||e.ctrlKey||e.shiftKey)return;e.preventDefault();open(a.dataset.id,true)});
window.addEventListener("popstate",function(){var v=new URLSearchParams(location.search).get("v");if(v)open(v,false)});
if(wide())layout.classList.add("two");
if(wideQ.addEventListener)wideQ.addEventListener("change",function(){layout.classList.toggle("two",wide());if(wide())apply()});
rels(document);marks();
var v=new URLSearchParams(location.search).get("v");if(v&&byId[v]&&byId[v].dataset.status!=="open"&&closed)closed.setAttribute("aria-pressed","true");if(v&&byId[v]){if(!wide()){location.replace(byId[v].querySelector("h3 a").getAttribute("href"));return}open(v,false)}
apply()})();`

const VACANCY_SCRIPT = `(function(){${COMMON_SCRIPT}initDetail(document)})();`

export function renderIndex(s: SiteInput): string {
  const now = new Date(s.generatedAt)
  const jobs = sortJobs(s.jobs)
  const openJobs = jobs.filter((j) => j.status === "open")
  const open = openJobs.length
  const offCount = jobs.length - open
  const showAll = open === 0
  const pool = showAll ? jobs : openJobs
  const count = (f: (j: Job) => boolean) => pool.filter(f).length
  // The year filter covers the archive too: choosing a year shows that year's old vacancies.
  const years = [...new Set(jobs.map((j) => j.posted_at.value.slice(0, 4)))].sort().reverse()
  const cities = [...new Set(pool.map((j) => j.city?.value).filter((c): c is string => !!c))].sort((a, b) => count((j) => j.city?.value === b) - count((j) => j.city?.value === a) || a.localeCompare(b, "ru"))
  const currencies = [...new Set(pool.map((j) => j.salary?.value.currency).filter((c): c is string => !!c))]
  const cur = currencies.length === 1 ? currencies[0]! : "RUB"
  const top = (j: Job) => (j.salary?.value.currency === cur ? Number(salaryTop(j)) || 0 : 0)
  const chips = [
    chip("city", "Город", cities.map((c) => ({ value: c, label: c, count: count((j) => j.city?.value === c) }))),
    chip("format", "Формат", (["OFFICE", "HYBRID", "REMOTE"] as const).map((f) => ({ value: f, label: cap(formatRu(f)), count: count((j) => j.format?.value === f) }))),
    chip("exp", "Опыт", EXP_BUCKETS.map((b) => ({ value: b.id, label: b.label, count: count((j) => expBucket(j) === b.id) }))),
    chip("income", "Доход", [
      { value: "any", label: "Указан", count: count((j) => top(j) > 0) },
      ...INCOME_STEPS.map((n) => ({ value: String(n), label: `от ${num(n)} ${CURRENCY[cur] ?? cur}`, count: count((j) => top(j) >= n) })),
    ]),
    chip("employment", "Занятость", (Object.keys(EMPLOYMENT_RU) as Employment[]).map((e) => ({ value: e, label: cap(EMPLOYMENT_RU[e]), count: count((j) => j.employment?.value === e) }))),
    years.length > 1 ? chip("year", "Год", years.map((y) => ({ value: y, label: y, count: jobs.filter((j) => j.posted_at.value.startsWith(y)).length }))) : "",
    `<li class="chip" data-saved hidden><button type="button" class="tog" aria-pressed="false">Сохранённые <span data-saved-n></span></button></li>`,
    offCount && !showAll ? `<li class="chip"><button type="button" class="tog" data-closed aria-pressed="false">Показать архив (${num(offCount)})</button></li>` : "",
  ]
    .filter(Boolean)
    .join("\n")
  const { brand, tagline } = brandOf(s.channelName)
  const about =
    stripEmoji(
      (s.channel?.description ?? "")
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean) ?? "",
    ) || tagline
  const subs = s.channel?.subscribers ? `${num(s.channel.subscribers)} ${plural(s.channel.subscribers, "подписчик", "подписчика", "подписчиков")}` : ""
  const sub = [about, subs, `обновлено ${date(s.generatedAt)}`].filter(Boolean).join(" · ")
  // The archive is in the heading too: a channel that has posted for years shows how much it has.
  const headCount = offCount && !showAll ? `${num(open)} ${plural(open, "открытая", "открытых", "открытых")}, ${num(offCount)} в архиве` : null
  const countText = `${num(open)} ${plural(open, "вакансия", "вакансии", "вакансий")}`
  const titleCount = headCount ?? countText
  const description = `${headCount ? `${num(open)} ${plural(open, "открытая вакансия", "открытые вакансии", "открытых вакансий")} и ${num(offCount)} в архиве` : countText} из Telegram-канала «${stripEmoji(s.channelName)}»: должность, зарплата, город, формат и контакт из поста. У каждой ссылка на исходный пост.`
  const ld = { "@context": "https://schema.org", "@type": "CollectionPage", name: `Вакансии ${brand}`, url: `${trim(s.publicBase)}/`, isPartOf: { "@type": "WebSite", name: s.channelName, url: s.channel?.telegram ?? s.blog } }
  const photo = photoName(s)
  return `${head(`Вакансии ${brand}: ${titleCount}`, description, `${trim(s.publicBase)}/`, `${ldScript(ld)}\n`, !!s.showcase, photo ? `${trim(s.publicBase)}/${photo}` : undefined)}<body data-store="${esc(storeKey(s))}">
${topBar(s, "./")}<main class="wrap">
<section class="head">
<h1>Вакансии ${esc(brand)}: ${titleCount}</h1>
<p class="sub">${esc(sub)}</p>
</section>
<form class="filters" role="search" aria-label="Поиск и фильтры" data-filters onsubmit="return false">
<div class="search">${ICON.search}<input type="search" name="q" placeholder="Должность или компания" aria-label="Поиск по должности и компании" autocomplete="off"></div>
<ul class="chips">
${chips}
</ul>
<div class="tools"><span data-count aria-live="polite">Найдено ${countText}</span>
<span class="sel"><label><span>Сортировка</span> <select name="sort" aria-label="Сортировка"><option value="date">по дате</option><option value="salary">по зарплате</option></select></label>
<label><span>Период</span> <select name="period" aria-label="Период"><option value="">за всё время</option><option value="30">за месяц</option><option value="7">за неделю</option></select></label></span></div>
</form>
${s.showcase ? `<p class="note">Демо: вакансии на дату снимка ${dmy(s.generatedAt)}, «открыта» значит открыта на эту дату. Контакты из постов скрыты, отклик через исходный пост.</p>\n` : ""}${showAll && jobs.length ? '<p class="note">Открытых вакансий сейчас нет: ниже закрытые и устаревшие, чтобы было видно, кого искал канал. Проверьте актуальность в исходном посте.</p>\n' : ""}<div class="layout" data-layout>
<div>
<ul class="jobs" data-list>
${jobs.map((j) => card(j, s, now, showAll)).join("\n")}
</ul>
<button type="button" class="btn ghost more" data-more hidden>Показать ещё</button>
<p class="empty" data-empty hidden>Ничего не нашлось. Попробуйте убрать фильтр.</p>
</div>
<div class="pane" data-pane aria-live="polite"></div>
</div>
</main>
${footer(s, "./")}<script>${INDEX_SCRIPT}</script>
</body>
</html>
`
}

const SOURCE_RU: Record<Field<unknown>["source"], string> = { post: "пост, правила", model: "модель, цитата найдена в посте", post_date: "дата поста", settings: "настройка valid_days" }

function provenance(j: Job): string {
  const rows: [string, Field<unknown> | undefined, string][] = [
    ["Должность", j.title, j.title?.value ?? ""],
    ["Компания", j.company, j.company?.value ?? ""],
    ["О работодателе", j.employer_note, j.employer_note?.value ?? ""],
    ["Город", j.city, j.city?.value ?? ""],
    ["Формат", j.format, j.format ? formatRu(j.format.value) : ""],
    ["Занятость", j.employment, j.employment ? EMPLOYMENT_RU[j.employment.value] : ""],
    ["Опыт", j.experience, j.experience ? expLabel(j.experience.value) : ""],
    ["Уровень", j.level, j.level?.value ?? ""],
    ["Зарплата", j.salary ?? j.salary_note, j.salary ? salaryText(j.salary.value) : (j.salary_note?.value ?? "")],
    ["Отклик", j.apply, j.apply?.value.label ?? ""],
    ["Закрыта", j.closed, j.closed ? "да" : ""],
    ["Опубликована", j.posted_at, date(j.posted_at.value)],
    ["Открыта до", j.valid_through, date(j.valid_through.value)],
  ]
  const body = rows
    .map(([name, f, shown]) => (f ? `<tr><th scope="row">${name}</th><td>${esc(shown)}</td><td>${SOURCE_RU[f.source]}</td><td>${f.quote ? esc(f.quote) : ""}</td></tr>` : `<tr><th scope="row">${name}</th><td class="muted">в посте нет</td><td></td><td></td></tr>`))
    .join("\n")
  return `<table>\n<thead><tr><th>Поле</th><th>Значение</th><th>Откуда</th><th>Цитата из поста</th></tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`
}

/** Intro paragraphs about the employer ("Мы - ...", "Компания ...", or naming the company) go to «О компании». */
function splitAbout(j: Job): { role: string[]; company: string[] } {
  const name = j.company?.value.toLowerCase()
  const role: string[] = []
  const company: string[] = []
  for (const a of j.about) {
    const t = a.value
    const aboutCompany = /^(мы|наша|наш|наши|компания|группа|холдинг|сеть|банк|фонд|клиент|заказчик|о компании)[\s,:]/iu.test(t) || (!!name && t.toLowerCase().startsWith(name))
    ;(aboutCompany ? company : role).push(t)
  }
  return { role, company }
}

/** «О вакансии»: the model's text, or a short summary from the post's own facts and intro. */
function summary(j: Job, role: string[]): string[] {
  if (j.description.source === "model") return [j.description.text]
  const at = j.company ? ` в ${j.company.value}` : j.employer_note ? ` ${j.employer_note.value}` : ""
  const facts = [placeOf(j), j.format ? formatRu(j.format.value) : "", j.employment ? EMPLOYMENT_RU[j.employment.value] : "", j.experience ? expLabel(j.experience.value).toLowerCase() : ""].filter(Boolean)
  // The first sentence only when it adds something to the title above it.
  const out = at || facts.length ? [`${displayTitle(j)}${at}.${facts.length ? ` ${cap(facts.join(", "))}.` : ""}`] : []
  out.push(...role)
  if (!role.length && j.responsibilities.length) {
    const main = j.responsibilities.slice(0, 2).map((r) => r.value.replace(/[.;]+$/, "").replace(/^./, (c) => c.toLowerCase()))
    out.push(`Главное в работе: ${main.join("; ")}.`)
  }
  return out
}

const STOP = new Set(["для", "and", "the", "или", "отдел", "компа", "of", "по", "head"])
const tokens = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3)
      .map((w) => w.slice(0, 5))
      .filter((w) => !STOP.has(w)),
  )

/** Up to four open vacancies of the same channel with a shared role word or tag. */
export function similarJobs(j: Job, all: Job[]): Job[] {
  const mine = tokens(displayTitle(j))
  return all
    .filter((o) => o.id !== j.id && o.status === "open")
    .map((o) => {
      let score = 0
      for (const t of tokens(displayTitle(o))) if (mine.has(t)) score += 2
      score += o.tags.filter((t) => j.tags.includes(t)).length
      if (score && j.city && o.city?.value === j.city.value) score += 1
      return { o, score }
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score || b.o.posted_at.value.localeCompare(a.o.posted_at.value))
    .slice(0, 4)
    .map((x) => x.o)
}

function applyText(j: Job): string {
  const a = j.apply!.value
  const link = `<a href="${esc(a.href)}" rel="noopener nofollow">${esc(a.label)}</a>`
  if (a.kind === "email") return `Напишите на почту ${link}.`
  if (a.kind === "telegram") return `Напишите в Telegram: ${link}.`
  return `Откликнитесь по ссылке из поста: ${link}.`
}

/** The vacancy itself: the same markup on its page and in the right pane of the list. */
function detail(s: SiteInput, j: Job, root: string, now: Date): string {
  const off = j.status !== "open"
  const org = orgOf(j)
  const pay = payOf(j)
  const tg = s.channel?.kind === "telegram"
  const postLabel = tg ? "пост в Telegram" : "исходный пост"
  const meta = [placeOf(j), j.format ? formatRu(j.format.value) : ""].filter(Boolean).map(esc)
  meta.push(`<time datetime="${esc(j.posted_at.value)}" data-rel data-prefix="опубликовано ">опубликовано ${esc(relDate(j.posted_at.value, now))}</time>`)
  meta.push(`источник: <a href="${esc(j.post.url)}" rel="noopener">${postLabel}</a>`)
  const chips = [j.format ? cap(formatRu(j.format.value)) : "", j.employment ? cap(EMPLOYMENT_RU[j.employment.value]) : "", j.experience ? expLabel(j.experience.value) : "", j.level ? `Уровень: ${j.level.value}` : ""].filter(Boolean)
  const offNote =
    j.status === "closed"
      ? `<p class="note">Вакансия закрыта: так сказано в посте («${esc(j.closed?.quote ?? "")}»).</p>\n`
      : j.status === "stale"
        ? `<p class="note">Пост опубликован ${date(j.posted_at.value)}, срок вакансии вышел ${date(j.valid_through.value)}. Возможно, она уже закрыта: проверьте в исходном посте.</p>\n`
        : s.showcase
          ? `<p class="note">Открыта на дату снимка ${dmy(s.generatedAt)}. Сейчас она может быть уже закрыта: проверьте в исходном посте.</p>\n`
          : ""
  const primary =
    canApply(j, s)
      ? `<a class="btn primary lg" href="${esc(j.apply!.value.href)}" rel="noopener nofollow">Откликнуться</a>`
      : `<a class="btn primary lg" href="${esc(j.post.url)}" rel="noopener">${ICON.tg}Открыть ${postLabel}</a>`
  const actions = `<div class="acts">${primary}
<button type="button" class="btn ghost lg" data-save="${esc(j.id)}" aria-pressed="false" title="Сохранить на этом устройстве">${ICON.save}<span>Сохранить</span></button>
<button type="button" class="btn ghost lg" data-share="${root}${esc(jobPath(j.id))}" title="Скопировать ссылку">${ICON.share}<span>Поделиться</span></button>
${canApply(j, s) ? `<p class="hint">Контакт из поста: ${esc(j.apply!.value.label)}</p>` : ""}</div><p class="toast" data-toast role="status"></p>`
  const { role, company } = splitAbout(j)
  const sec = (h: string, body: string) => (body ? `<section class="sec"><h2>${h}</h2>\n${body}</section>\n` : "")
  const list = (items: Field<string>[]) => (items.length ? `<ul>${items.map((i) => `<li>${esc(i.value)}</li>`).join("")}</ul>` : "")
  const companyBody =
    j.company || j.employer_note || company.length
      ? [
          j.company ? `<p><b>${esc(j.company.value)}</b>${j.employer_note ? `, ${esc(j.employer_note.value)}` : ""}</p>` : j.employer_note ? `<p>${esc(cap(j.employer_note.value))}. Название компании в посте не указано.</p>` : "",
          ...company.map((p) => `<p>${esc(p)}</p>`),
        ]
          .filter(Boolean)
          .join("\n")
      : ""
  const howBody = off
    ? ""
    : s.showcase
      ? `<p>Это демо: контакт из поста скрыт. Откликнуться можно в исходном посте: <a href="${esc(j.post.url)}" rel="noopener">${postLabel}</a>.</p>`
      : j.apply
        ? `<p>${applyText(j)}</p>`
        : `<p>Контакт для отклика в посте не указан. Откройте <a href="${esc(j.post.url)}" rel="noopener">${postLabel}</a>.</p>`
  const gaps = googleGaps(j)
  const sourceBody = `${j.source_text ? `<blockquote>${esc(j.source_text)}</blockquote>` : `<p class="muted">Текст поста здесь не показан${off ? ": вакансия закрыта или устарела" : ""}.</p>`}
<p class="muted"><a href="${esc(j.post.url)}" rel="noopener">${esc(j.post.url.replace(/^https:\/\//, ""))}</a>, ${date(j.post.created_at)}</p>
<details class="prov"><summary>Откуда взято каждое поле</summary><div><p class="muted">Описание: ${j.description.source === "model" ? "переписано моделью, числа, ссылки и имена сверены с постом" : "собрано по шаблону из найденных полей"}. Разбор: ${esc(j.extractor)}.${gaps.length ? ` Для Google Jobs не хватает: ${esc(gaps.join(", "))}.` : " Разметка JobPosting полная для Google Jobs."}</p>
${provenance(j)}</div></details>`
  const sim = similarJobs(j, s.jobs)
  const simBody = sim.length
    ? `<ul class="sim">${sim
        .map((o) => {
          const p = payOf(o)
          const line = [orgOf(o), placeOf(o), p?.text].filter(Boolean).join(" · ")
          return `<li>${logo(o)}<div><a href="${root}${esc(jobPath(o.id))}" data-id="${esc(o.id)}">${esc(cardTitle(o))}</a>${line ? `<p>${esc(line)}</p>` : ""}</div></li>`
        })
        .join("")}</ul>`
    : ""
  return `<article class="detail" data-detail="${esc(j.id)}">
<div class="dco">${logo(j)}${org ? `<span>${esc(org)}</span>` : '<span class="muted">Работодатель в посте не назван</span>'}</div>
<h1>${esc(displayTitle(j))}</h1>
<p class="meta">${meta.join(" · ")}</p>
${chips.length ? `<ul class="tags">${chips.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>\n` : ""}${pay ? `<p class="pay">${esc(pay.text)}${pay.note ? `<small>${esc(pay.note)}</small>` : ""}</p>\n` : ""}${offNote}${actions}
${sec(
  "О вакансии",
  summary(j, role)
    .map((p) => `<p>${esc(p)}</p>`)
    .join("\n"),
)}${sec("Обязанности", list(j.responsibilities))}${sec("Требования", list(j.requirements))}${sec("Условия", list(j.conditions))}${sec("О компании", companyBody)}${sec("Как откликнуться", howBody)}${sec("Исходный пост", sourceBody)}${sec("Похожие вакансии", simBody)}</article>`
}

export function renderJob(s: SiteInput, j: Job): string {
  const now = new Date(s.generatedAt)
  const title = displayTitle(j)
  const ld = s.showcase ? null : jobPostingLd(j, s)
  const off = j.status !== "open"
  const org = orgOf(j)
  const root = "../../"
  const photo = photoName(s)
  const { brand } = brandOf(s.channelName)
  const tg = s.channel?.kind === "telegram"
  const crumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: `Вакансии ${brand}`, item: `${trim(s.publicBase)}/` },
      { "@type": "ListItem", position: 2, name: title, item: jobUrl(s, j.id) },
    ],
  }
  const mbar =
    canApply(j, s)
      ? `<a class="btn primary lg" href="${esc(j.apply!.value.href)}" rel="noopener nofollow">Откликнуться</a>`
      : `<a class="btn primary lg" href="${esc(j.post.url)}" rel="noopener">Открыть ${tg ? "пост в Telegram" : "исходный пост"}</a>`
  return `${head(`${title}${org ? `, ${org}` : ""} - вакансии ${brand}`, j.description.text, jobUrl(s, j.id), `${ld ? `${ldScript(ld)}\n` : ""}${ldScript(crumbs)}\n`, off || !!s.showcase, photo ? `${trim(s.publicBase)}/${photo}` : undefined)}<body class="has-mbar" data-store="${esc(storeKey(s))}">
${topBar(s, root)}<main class="wrap" style="max-width:860px;padding-bottom:40px">
<nav aria-label="Навигация"><ol class="crumbs"><li><a href="${esc(s.channel?.telegram ?? s.blog)}" rel="noopener">${esc(brand)}</a></li><li aria-hidden="true">${ICON.chev}</li><li><a href="${root}">Вакансии</a></li><li aria-hidden="true">${ICON.chev}</li><li aria-current="page">${esc(cardTitle(j))}</li></ol></nav>
${detail(s, j, root, now)}
<div class="chan">${avatar(s, root)}<div><p><b>${esc(brand)}</b></p><p class="muted">${s.channel?.subscribers ? `${num(s.channel.subscribers)} ${plural(s.channel.subscribers, "подписчик", "подписчика", "подписчиков")}` : tg ? "Telegram-канал" : "блог канала"}</p></div><a class="btn ghost sm" href="${root}">Все вакансии канала</a></div>
</main>
<div class="mbar">${mbar}<button type="button" class="btn ghost lg" data-save="${esc(j.id)}" aria-pressed="false" aria-label="Сохранить">${ICON.save}<span>Сохранить</span></button></div>
${footer(s, root)}<script>${VACANCY_SCRIPT}</script>
</body>
</html>
`
}

export function renderSitemap(s: SiteInput): string {
  const base = trim(s.publicBase)
  const urls = [`  <url><loc>${xml(`${base}/`)}</loc><lastmod>${s.generatedAt.slice(0, 10)}</lastmod></url>`]
  for (const j of sortJobs(s.jobs).filter((x) => x.status === "open")) urls.push(`  <url><loc>${xml(jobUrl(s, j.id))}</loc><lastmod>${j.posted_at.value.slice(0, 10)}</lastmod></url>`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`
}

export function renderLlms(s: SiteInput): string {
  const jobs = sortJobs(s.jobs)
  const line = (j: Job) => `- [${displayTitle(j).replace(/[[\]]/g, "")}](${jobUrl(s, j.id)}): ${[oneLine(j), `пост ${j.posted_at.value.slice(0, 10)}`].filter(Boolean).join("; ")}`
  const open = jobs.filter((j) => j.status === "open")
  const off = jobs.filter((j) => j.status !== "open")
  const where = s.channel?.telegram ?? s.blog
  return `# Вакансии: ${s.channelName}\n\n> Вакансии из постов Telegram-канала «${s.channelName}» (${where}). У каждой вакансии ссылка на исходный пост; поля взяты из текста поста, пустое поле значит, что в посте этого нет.${s.showcase ? ` Демо из сохранённой копии ленты: статусы на дату снимка ${dmy(s.generatedAt)}, контакты скрыты.` : ""}\n\n## Открытые${s.showcase ? ` на ${dmy(s.generatedAt)}` : ""}\n\n${open.map(line).join("\n") || "Открытых вакансий нет."}\n${off.length ? `\n## Закрытые и устаревшие\n\n${off.map((j) => `${line(j)} (${STATUS_RU[j.status].toLowerCase()})`).join("\n")}\n` : ""}`
}

/**
 * The showcase copy of the input: contacts masked everywhere (the channel's own name stays); a closed
 * or stale vacancy loses the post text, the quotes and the contact.
 */
export function showcaseInput(s: SiteInput): SiteInput {
  const keep = new Set([s.channel?.username?.toLowerCase()].filter((x): x is string => !!x))
  const jobs = s.jobs.map((j0) => {
    const j = maskDeep(j0, keep)
    if (j.status === "open") return j
    const out = { ...j, source_text: "", warnings: [] as string[] } as Job
    for (const k of Object.keys(out) as (keyof Job)[]) {
      const v = out[k] as unknown
      const unquote = (f: unknown) => (f && typeof f === "object" && "source" in f ? { ...(f as Field<unknown>), quote: undefined } : f)
      ;(out as unknown as Record<string, unknown>)[k] = Array.isArray(v) ? v.map(unquote) : unquote(v)
    }
    if (out.apply) out.apply = { value: { kind: "url", href: j.post.url, label: "скрыт в демо" }, source: out.apply.source }
    return out
  })
  const channel = s.channel ? { ...s.channel, ...(s.channel.description ? { description: maskContacts(s.channel.description, keep) } : {}) } : undefined
  return { ...s, jobs, ...(channel ? { channel } : {}) }
}

/** jobs.json of a showcase: what the list shows, no post text, quotes or contacts. */
function showcaseJson(s: SiteInput): unknown {
  return {
    channel: s.channelName,
    telegram: s.channel?.telegram,
    snapshot_at: s.generatedAt,
    showcase: true,
    jobs: s.jobs.map((j) => ({
      id: j.id,
      url: jobUrl(s, j.id),
      post: j.post.url,
      status: j.status,
      posted_at: j.posted_at.value,
      title: displayTitle(j),
      ...(j.company ? { company: j.company.value } : {}),
      ...(j.city ? { city: j.city.value } : {}),
      ...(j.format ? { format: j.format.value } : {}),
      ...(j.employment ? { employment: j.employment.value } : {}),
      ...(j.salary ? { salary: j.salary.value } : {}),
    })),
  }
}

/**
 * Writes the whole site into `dir`, replacing what was there only once every file is written: the new
 * site goes into a folder next to it first, so a failure on the way leaves the old site whole.
 * Returns the written paths.
 */
export function writeSite(dir: string, input: SiteInput): string[] {
  const s = input.showcase ? showcaseInput(input) : input
  const tmp = `${dir.replace(/\/+$/, "")}.new-${process.pid}`
  rmSync(tmp, { recursive: true, force: true })
  const files: string[] = []
  const put = (rel: string, body: string | Uint8Array) => {
    const p = join(tmp, rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, body)
    files.push(rel)
  }
  try {
    put("index.html", renderIndex(s))
    for (const j of s.jobs) put(join(jobPath(j.id), "index.html"), renderJob(s, j))
    if (s.photo) put(photoName(s)!, s.photo.bytes)
    if (!s.showcase) {
      put("sitemap.xml", renderSitemap(s))
      put("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${trim(s.publicBase)}/sitemap.xml\n`)
    }
    put("llms.txt", renderLlms(s))
    const json = s.showcase ? showcaseJson(s) : { channel: s.channelName, blog: s.blog, telegram: s.channel?.telegram, generated_at: s.generatedAt, provider: s.provider, demo: s.demo, jobs: s.jobs }
    put("jobs.json", `${JSON.stringify(json, null, 2)}\n`)
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true })
    throw e
  }
  mkdirSync(dirname(dir), { recursive: true })
  rmSync(dir, { recursive: true, force: true })
  renameSync(tmp, dir)
  return files
}
