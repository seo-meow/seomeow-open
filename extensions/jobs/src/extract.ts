/**
 * Rule-based extraction: the fields of one vacancy from the lines of its part of the post. No
 * model, no network. A field is set only when the post says it, and its `quote` is the line it was
 * read from; nothing is guessed (a salary without a currency keeps its numbers but no currency, a
 * missing city stays missing).
 */
import { hasRole, isHeading, isLookingTitle, isTitleLine, LOOKING_LEAD } from "./detect.js"
import { type Line, norm, stripEmoji, uni } from "./text.js"
import type { Apply, Employment, Field, Period, Salary, WorkFormat } from "./types.js"

export interface Extracted {
  title?: Field<string>
  /** "в крупную FMCG-группу, производителя продуктов питания": the employer described, its name not given. */
  employer_note?: Field<string>
  company?: Field<string>
  city?: Field<string>
  country?: Field<string>
  format?: Field<WorkFormat>
  employment?: Field<Employment>
  level?: Field<string>
  salary?: Field<Salary>
  /** "Зарплата: по договорённости": said in the post, no numbers. */
  salary_note?: Field<string>
  /** Years of experience the post asks for at least ("опыт от 5 лет" -> 5, "без опыта" -> 0). */
  experience?: Field<number>
  about: Field<string>[]
  requirements: Field<string>[]
  responsibilities: Field<string>[]
  conditions: Field<string>[]
  apply?: Field<Apply>
  closed?: Field<true>
}

const quoteOf = (s: string) => (s.length > 240 ? `${s.slice(0, 237)}...` : s)
const field = <T>(value: T, line: string): Field<T> => ({ value, source: "post", quote: quoteOf(line) })

type Section = "requirements" | "responsibilities" | "conditions" | "about"
type Label = Section | "company" | "city" | "format" | "employment" | "salary" | "contact" | "level" | "title"

const LABELS: [RegExp, Label][] = [
  [/^(компания|работодатель|company|employer)$/, "company"],
  [/^(город|локация|location|место работы|где|офис)$/, "city"],
  [/^(формат|формат работы|format|режим работы)$/, "format"],
  [/^(занятость|тип занятости|график|employment|тип)$/, "employment"],
  [/^(зарплата|заработная плата|зп|з\/п|оклад|вилка|доход|компенсация|оплата|salary|compensation|ставка)$/, "salary"],
  [/^(контакт|отклик|откликнуться|писать|пишите|резюме|присылайте|направляйте|отправляйте|contacts?|apply|cv)/, "contact"],
  [/^(уровень|уровень человека|грейд|level|seniority|позиция уровня)$/, "level"],
  [/^(должность|позиция|роль|position|role|вакансия|vacancy)$/, "title"],
  [/^(продукт|о компании|о продукте|о роли|о позиции|общими словами|сегмент|проект|о проекте|about|about us|кто мы)$/, "about"],
  [/^(обязанности|должностные обязанности|задачи|ключевые задачи|основные задачи|ключевые задачи и требования|задачи и требования|ключевые зоны ответственности|зона ответственности|зоны ответственности|функционал|текущая задача|чем предстоит заниматься|что предстоит делать|что делать|что нужно делать|ты будешь|вы будете|responsibilities|you will|what you('| wi)ll do)$/, "responsibilities"],
  [/^(требования|требования к [а-яё ]+|требуемые навыки|навыки|что нужно от (кандидата|тебя|вас)|основные требования|ключевые требования|что критично|что для нас важно|для нас важно|языки|ожидаем|мы ждем|мы ожидаем|что нужно|нам важно|важно|ты нам подходишь, если|must have|requirements|you have|будет плюсом|nice to have)$/, "requirements"],
  [/^(условия|мы предлагаем|предлагаем|что предлагаем|что мы предлагаем|бонусы|плюшки|conditions|we offer|benefits|perks)$/, "conditions"],
]

const SECTIONS: Label[] = ["about", "responsibilities", "requirements", "conditions"]

function labelOf(line: string, boldOnly = false): { label: Label; value: string } | null {
  // A bold line on its own is a section heading even without a colon ("Ключевые задачи").
  const m = /^\s*([A-Za-zА-Яа-яЁё/ ,']{2,40}?)\s*[:：]\s*(.*)$/u.exec(stripEmoji(line)) ?? (boldOnly ? /^\s*([A-Za-zА-Яа-яЁё/ ,']{2,40}?)\s*()$/u.exec(stripEmoji(line)) : null)
  if (m) {
    const key = norm(m[1]!)
    for (const [re, label] of LABELS) if (re.test(key)) return { label, value: m[2]!.trim() }
  }
  // A plain line that is only a section name ("Требования к кандидату", "Должностные обязанности") is a heading too.
  const bare = /^\s*([A-Za-zА-Яа-яЁё/ ,']{2,60}?)\s*$/u.exec(stripEmoji(line))
  if (bare) {
    const key = norm(bare[1]!)
    for (const [re, label] of LABELS) if (SECTIONS.includes(label) && re.test(key)) return { label, value: "" }
  }
  return null
}

const BULLET = /^\s*([-\u2013\u2014\u2022\u00b7\u25aa\u25fe\u25a0\u25cf\u25c6\u25c7*+]|\d{1,2}[.)])\s*/u
const clean = (s: string) => stripEmoji(s.replace(BULLET, "")).replace(/[;,.]\s*$/, "").trim()

// --- cities and countries -------------------------------------------------------------------

const CITIES: [RegExp, string, string][] = [
  [uni(/москв[аеуы]|\bмск\b|moscow/), "Москва", "RU"],
  [uni(/санкт-петербург\w*|\bспб\b|питер\w*|petersburg/), "Санкт-Петербург", "RU"],
  [/новосибирск\w*/, "Новосибирск", "RU"],
  [/екатеринбург\w*/, "Екатеринбург", "RU"],
  [/казан[ьи]/, "Казань", "RU"],
  [/нижн\w+ новгород\w*/, "Нижний Новгород", "RU"],
  [/краснодар\w*/, "Краснодар", "RU"],
  [/самар[аеуы]/, "Самара", "RU"],
  [/ростов\w*-на-дону/, "Ростов-на-Дону", "RU"],
  [/перм[ьи]/, "Пермь", "RU"],
  [/воронеж\w*/, "Воронеж", "RU"],
  [uni(/уф[аеуы]\b/), "Уфа", "RU"],
  [/челябинск\w*/, "Челябинск", "RU"],
  [/томск\w*/, "Томск", "RU"],
  [/иннополис\w*/, "Иннополис", "RU"],
  [/минск\w*/, "Минск", "BY"],
  [/алмат[аы]\w*/, "Алматы", "KZ"],
  [/астан[аеуы]/, "Астана", "KZ"],
  [/ташкент\w*/, "Ташкент", "UZ"],
  [/ереван\w*/, "Ереван", "AM"],
  [/тбилиси/, "Тбилиси", "GE"],
  [/белград\w*/, "Белград", "RS"],
  [/лимассол\w*|limassol/, "Лимассол", "CY"],
  [/дуба[ийе]|dubai/, "Дубай", "AE"],
  [/абу-даби|abu dhabi/, "Абу-Даби", "AE"],
  [/калининград\w*/, "Калининград", "RU"],
  [/красноярск\w*/, "Красноярск", "RU"],
  [/тюмен[ьи]/, "Тюмень", "RU"],
  [/ярославл[ьеи]/, "Ярославль", "RU"],
  [/владивосток\w*/, "Владивосток", "RU"],
  [/иркутск\w*/, "Иркутск", "RU"],
  [/волгоград\w*/, "Волгоград", "RU"],
  [/саратов\w*/, "Саратов", "RU"],
  [uni(/\bтул[аеуы]\b/), "Тула", "RU"],
  [/калуг[аеуи]/, "Калуга", "RU"],
  [/липецк\w*/, "Липецк", "RU"],
  [/белгород\w*/, "Белгород", "RU"],
  [/сочи/, "Сочи", "RU"],
  [/омск\w*/, "Омск", "RU"],
  [/советск\w*/, "Советск", "RU"],
  [/бишкек\w*/, "Бишкек", "KG"],
  [/баку/, "Баку", "AZ"],
  [/стамбул\w*|istanbul/, "Стамбул", "TR"],
  [/амстердам\w*|amsterdam/, "Амстердам", "NL"],
  [/варшав\w*|warsaw/, "Варшава", "PL"],
  [/белград|belgrade/, "Белград", "RS"],
  [/кипр\w*|cyprus/, "Кипр", "CY"],
  [/берлин\w*|berlin/, "Берлин", "DE"],
  [/лондон\w*|london/, "Лондон", "GB"],
]

export function findCity(lines: string[]): { city: Field<string>; country: Field<string> } | undefined {
  for (const line of lines) {
    // "Санкт\u2011Петербург" is written with a non-breaking hyphen too.
    const n = norm(line).replace(/[\u2010-\u2015]/g, "-")
    // "2 часа от Москвы" is a distance, not the city.
    if (/час\S* от /.test(n)) continue
    // The city named first in the line wins: "Советск (70%) и Нижний Новгород (30%)" -> Советск.
    let best: { at: number; name: string; cc: string } | undefined
    for (const [re, name, cc] of CITIES) {
      // \w in the list is ASCII-only under the u flag: letters of any script instead.
      const m = new RegExp(`(^|[^а-яёa-z])(${re.source.replace(/\\w/g, "\\p{L}")})`, "u").exec(n)
      if (m && (!best || m.index < best.at)) best = { at: m.index, name, cc }
    }
    if (best) return { city: field(best.name, line), country: field(best.cc, line) }
  }
  return undefined
}

/** For remote work: the country candidates must be in, when the post names it. */
function findRemoteCountry(lines: string[]): Field<string> | undefined {
  for (const line of lines) {
    const n = norm(line)
    if (uni(/(из|по|в|резидент\w*|гражданств\w*) (рф|росси[ия])|\bрф\b|только росси/).test(n)) return field("RU", line)
  }
  return undefined
}

// --- format, employment, closed --------------------------------------------------------------

function findFormat(lines: string[]): Field<WorkFormat> | undefined {
  for (const line of lines) {
    const n = norm(line)
    if (/гибрид|hybrid/.test(n)) return field("HYBRID", line)
    if (uni(/удал[её]нн?о|удаленк|удал[её]нн(ая|ый|ой|ую) (работ|формат)|\bremote\b|из любой точки|full[- ]remote/).test(n.replace(/ё/g, "е"))) return field("REMOTE", line)
    if (uni(/в офисе|\bофис\b|офисн|\boffice\b|on-?site/).test(n)) return field("OFFICE", line)
  }
  return undefined
}

function findEmployment(lines: string[]): Field<Employment> | undefined {
  for (const line of lines) {
    const n = norm(line)
    if (uni(/стажировк|стаж[её]р|internship|\bintern\b/).test(n)) return field("INTERN", line)
    if (/частичн\w* занятост|неполн\w* (день|занятост)|part[- ]time|парт-тайм/.test(n)) return field("PART_TIME", line)
    if (/полн\w* (день|занятост)|full[- ]time|фулл-тайм|5\/2/.test(n)) return field("FULL_TIME", line)
    if (uni(/проектн\w* (работ|занятост)|фриланс|freelance|контракт|contract|подряд|самозанят|\bгпх\b/).test(n)) return field("CONTRACTOR", line)
    if (/временн\w* (работ|занятост)|на время|temporary|сезонн/.test(n)) return field("TEMPORARY", line)
  }
  return undefined
}

function findClosed(lines: string[]): Field<true> | undefined {
  for (const line of lines) {
    const n = norm(line)
    if (uni(/\((закрыт[аоы]?|closed|неактуальн\w*)\)|ваканси\w* закрыт|позици\w* закрыт|уже закрыт|уже нашли|неактуальн|\[closed\]|position (is )?(closed|filled)|^закрыт[оа]?\b/).test(n)) return field(true as const, line)
  }
  return undefined
}

// --- salary ---------------------------------------------------------------------------------

const CURRENCIES: [RegExp, string][] = [
  // "200тр" is "200 тысяч рублей".
  [uni(/₽|руб|\bр\.|\brub\b|\bрублей\b|\d\s?т\.?р\b/), "RUB"],
  [/usdt/, "USDT"],
  [/\$|usd|доллар/, "USD"],
  [uni(/€|\beur\b|евро/), "EUR"],
  [uni(/₸|тенге|\bkzt\b/), "KZT"],
  [uni(/\bbyn\b|бел\.? ?руб/), "BYN"],
  [uni(/£|\bgbp\b/), "GBP"],
]
const SALARY_WORD = uni(/зарплат|заработн|з\/п|\bзп\b|оклад|вилка|доход|компенсац|оплата|salary|ставка|\bgross\b|\bnet\b|на руки/)

/** Amounts in a line: "250 000", "250k", "250 тыс", "1,5 млн", "$3000". */
function amounts(line: string): { value: number; index: number; mult: number }[] {
  const out: { value: number; index: number; mult: number }[] = []
  const re = /(\d{1,3}(?:[ \u00a0\u202f\u2009]\d{3})+|\d+(?:[.,]\d+)?)\s*(k|к|тыс\.?|тысяч\w*|т\.?р\.?|млн|m)?(?![\d%])/giu
  for (const m of line.matchAll(re)) {
    const raw = m[1]!.replace(/[ \u00a0\u202f\u2009]/g, "").replace(",", ".")
    const unit = (m[2] ?? "").toLowerCase()
    const mult = /^(k|к|тыс|т\.?р)/.test(unit) ? 1000 : /^(млн|m)$/.test(unit) ? 1_000_000 : 1
    const v = Number(raw) * mult
    if (Number.isFinite(v) && v >= 10) out.push({ value: Math.round(v), index: m.index ?? 0, mult })
  }
  return out
}

export function parseSalary(line: string, labelled = false): Salary | undefined {
  const n = norm(line)
  const currency = CURRENCIES.find(([re]) => re.test(n))?.[1]
  if (!currency && !labelled && !SALARY_WORD.test(n)) return undefined
  // Years of experience and other counts are not money.
  const all = amounts(line)
  // "120 - 160 тыс.": the unit after the second number belongs to both.
  if (all.length >= 2 && all[0]!.mult === 1 && all[1]!.mult > 1 && all[0]!.value * all[1]!.mult <= all[1]!.value) all[0] = { ...all[0]!, value: all[0]!.value * all[1]!.mult, mult: all[1]!.mult }
  const nums = all.filter((a) => (currency ? a.value >= 10 : a.value >= 1000 && !(a.mult === 1 && a.value >= 1900 && a.value <= 2100)))
  if (!currency && !labelled && !nums.some((a) => a.mult > 1)) return undefined
  if (!nums.length) return undefined
  const period: Period = uni(/в час|\/ ?час|per hour|\/ ?h(our)?\b|hourly|почасов/).test(n) ? "HOUR" : /в день|\/ ?день|per day|daily|за смену/.test(n) ? "DAY" : /в год|\/ ?год|per year|annual|yearly|годов/.test(n) ? "YEAR" : "MONTH"
  const gross = uni(/\bgross\b|гросс|до вычета|до налог/).test(n) ? true : uni(/\bnet\b|на руки|нетто|после вычета/).test(n) ? false : undefined
  const before = (i: number) => n.slice(Math.max(0, i - 8), i)
  const first = nums[0]!
  const s: Salary = { period, ...(currency ? { currency } : {}), ...(gross !== undefined ? { gross } : {}) }
  if (nums.length >= 2 && nums[1]!.value >= first.value) {
    s.min = first.value
    s.max = nums[1]!.value
  } else if (/(^|\s)до\s*$|up to\s*$/.test(before(first.index))) s.max = first.value
  else if (/(^|\s)(от|from)\s*$/.test(before(first.index))) s.min = first.value
  else {
    s.min = first.value
    s.max = first.value
  }
  return s
}

// --- application contact --------------------------------------------------------------------

function findApply(lines: Line[], contactLines: Line[], ownChannel?: string): Field<Apply> | undefined {
  const own = ownChannel?.toLowerCase()
  const usable = (l: Line) => l.links.filter((k) => !(own && k.kind === "telegram" && k.href.toLowerCase() === `https://t.me/${own}`))
  const toApply = (k: Line["links"][number]): Apply => ({ kind: k.kind, href: k.href, label: k.text || k.href })
  for (const l of contactLines) {
    const k = usable(l)[0]
    if (k) return field(toApply(k), l.text)
  }
  for (const l of lines) {
    const k = usable(l).find((x) => x.kind === "url" && /отклик|ваканс|подробн|форм|apply|резюме|ссылк|тут|здесь|here|link/i.test(`${x.text} ${l.text}`))
    if (k) return field(toApply(k), l.text)
  }
  for (const kind of ["email", "telegram", "url"] as const) {
    for (const l of lines) {
      const k = usable(l).find((x) => x.kind === kind)
      if (k) return field(toApply(k), l.text)
    }
  }
  return undefined
}

// --- title and company ----------------------------------------------------------------------

/** An industry after "в" is not a company: "CEO с опытом в FMCG". */
const INDUSTRY = /^(fmcg|it|ит|retail|ритейл|b2b|b2c|финтех|fintech|e-?commerce|horeca|agro|агро|pharma|фарм\S*|edtech|healthtech|gamedev|ai|ии|r&d|телеком\S*|ресторан\S*|медиа|девелопмент|строительств\S*|производств\S*|логистик\S*|банк(инг)?|страхован\S*|ecom|marketplace|маркетплейс\S*)(\s|$|-)|(role|роль|leader|лидер|founder|основатель|партн[её]р)\b|-компани/i

/**
 * "Исполнительного директора" -> "Исполнительный директор": the role after "ищу" / "ищет" / "поиск" back to the
 * nominative. Changes the words up to the first role noun; the rest ("управляющей компании") stays as written.
 */
export function nominative(phrase: string): string {
  const words = phrase.trim().split(/\s+/)
  const head = words.slice(0, 4).findIndex((w) => hasRole(w.toLowerCase()))
  if (head < 0) return phrase.trim()
  const adj = (w: string) =>
    w.replace(/([\p{L}]+?)(ого|его)$/u, (_, stem: string, end: string) => stem + (end === "его" || /[гкхжшчщ]$/iu.test(stem) ? "ий" : "ый")).replace(/ую$/u, "ая").replace(/юю$/u, "яя")
  return words
    .map((w, i) => {
      if (i > head) return w
      if (/(ого|его|ую|юю)$/u.test(w)) return adj(w)
      if (i < head) return w
      // "Аналитика-ресечера" -> "Аналитик-ресечер": each part of a hyphenated role.
      return w
        .split("-")
        .map((part) => {
          if (/[^аеёиоуыэюя]я$/iu.test(part)) return part.slice(0, -1) + "ь"
          if (/[^аеёиоуыэюя]а$/iu.test(part)) return part.slice(0, -1)
          if (/[^аеёиоуыэюя]у$/iu.test(part)) return part.slice(0, -1) + "а"
          return part
        })
        .join("-")
    })
    .join(" ")
}

/**
 * "личного ассистента, Москва, с гибридным графиком" -> "личного ассистента": the sentence after the role ends at
 * ".", "!", ":", " - ", "который"; a comma ends it only before a city, a format or a schedule
 * ("директора по маркетингу, брендам и развитию" keeps its list).
 */
function cutSentence(t: string): string {
  let s = t.split(/[.!?;:]|\s[-–—]\s|,?\s(?:котор|чтобы|для работы)/u)[0]!
  const parts = s.split(",")
  const end = parts.findIndex((p, i) => i > 0 && (!!findCity([p]) || !!findFormat([p]) || uni(/^\s*(с|со)\s|график|офис|удал[её]н|гибрид|полн\w* занятост/i).test(p)))
  if (end > 0) s = parts.slice(0, end).join(",")
  return s.trim()
}

/**
 * The role of a post taken whole, when no line is a title: "Ищут в IT-компанию Юриста-международника на позицию
 * ...", "В новую клинику требуются: / Врач-акушер-гинеколог". The phrase after a hiring verb, else the first
 * short line with a role. Undefined when nothing reads as a role.
 */
export function roleTitle(lines: Line[]): Field<string> | undefined {
  const verb = uni(/(?:^|[\s,.!])(?:ищем|ищу|ищет|ищут|требуется|требуются|нужен|нужна|нужны|в (?:активных )?поисках|приглашает на (?:постоянную )?работу|на позицию|на должность)\s+(?:(?:в|во|для)\s+[^,.!:]{2,60}?\s+)?(.{3,})$/i)
  for (const l of lines) {
    if (isHashtagLineText(l.text)) continue
    const t = stripEmoji(l.text).replace(/#([\p{L}\p{N}_]+)/gu, "$1").trim()
    const m = verb.exec(t)
    if (m && hasRole(m[1]!.slice(0, 60))) {
      const role = nominative(cutSentence(m[1]!)).replace(/[\s.,:;!]+$/, "")
      if (role.length >= 3 && role.length <= 90 && hasRole(role)) return field(role.charAt(0).toUpperCase() + role.slice(1), l.text)
    }
    if (t.length <= 100 && hasRole(t)) {
      const { title } = splitTitle(t)
      if (title.length <= 90 && hasRole(title) && !labelOf(t)) return field(title, l.text)
    }
  }
  return undefined
}

const isHashtagLineText = (t: string) => /^\s*(#[\p{L}\p{N}_]+[\s,]*)+$/u.test(stripEmoji(t))

/** "Продакт-оунер в Ростелеком ИТ" -> title and company; a lowercase word after "в" is not a company. */
export function splitTitle(raw: string): { title: string; company?: string; note?: string } {
  let t = stripEmoji(raw)
    .replace(/^[^\p{L}\p{N}"«(]+/u, "")
    .replace(/^\s*\d{1,2}[.)]\s*/, "")
    .replace(/^\s*\((закрыт[аоы]?|closed)\)\s*/i, "")
    .replace(/^(вакансия|vacancy|ищем|ищу|hiring)\s*[:\-–—!]\s*/i, "")
    .trim()
  let seeker: string | undefined
  // "Ищу Исполнительного директора, который ...": the role is in the accusative, the sentence goes on.
  // "Ozon Банк ищет главного экономиста по ...": the same, with the company before the verb.
  const seeks = uni(/^(.{2,40}?)\s+(?:ищет|ищут)\s+(.+)$/i).exec(t)
  if (seeks && hasRole(seeks[2]!) && !hasRole(seeks[1]!)) {
    seeker = companyFromSentence(t)
    t = seeks[2]!
  }
  const looking = !!seeker || LOOKING_LEAD.test(t)
  t = t.replace(LOOKING_LEAD, "")
  if (looking) t = nominative(cutSentence(t))
  t = t.replace(/[\s.,:;!]+$/, "").trim()
  t = t.charAt(0).toUpperCase() + t.slice(1)
  if (seeker) {
    const r = splitTitle(t)
    return { ...r, company: r.company ?? seeker }
  }
  // "Директор по маркетингу в крупную FMCG-группу": the employer is described, not named.
  const note = /^(.*?)\s+((?:в|во)\s+(?:крупн|международн|российск|динамичн|быстрорастущ|ведущ|известн|компани|групп|холдинг|сеть|сет[иь]|розничн|производствен|федеральн|стартап|продуктов|банк|подписочн|лидер|один из|одну из)[^]*)$/iu.exec(t)
  if (note && hasRole(note[1]!)) return { title: note[1]!.trim(), note: note[2]!.trim() }
  // "CEO с опытом в FMCG: производство бытовой химии": what follows the colon is a description.
  const colon = /^(.{3,}?):\s+\S/u.exec(t)
  if (colon && hasRole(colon[1]!)) t = colon[1]!.trim()
  const m = /^(.*?)\s+(?:в|во|at|@|\|)\s+((?:["«]|[A-ZА-ЯЁ0-9])[^]*)$/u.exec(t) ?? /^(.*?)\s*@\s*(.+)$/u.exec(t)
  // "Chief Financial Officer | CFO": the part after "|" is the same role, not a company.
  // "... в Санкт-Петербурге": a city, read into its own field, not a company.
  if (m && hasRole(m[1]!) && findCity([m[2]!.split(/[,(]/)[0]!])?.city && m[2]!.split(/\s+/).length <= 3) return { title: m[1]!.trim() }
  if (m && hasRole(m[1]!) && !hasRole(m[2]!) && !INDUSTRY.test(m[2]!) && !/\s(с|со|для|по)$/i.test(m[1]!)) return { title: m[1]!.trim(), company: m[2]!.split(/[:(]/)[0]!.replace(/[«»"]/g, "").trim() }
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/u.exec(t)
  if (dash && hasRole(dash[1]!) && !hasRole(dash[2]!) && dash[2]!.length <= 60)
    return INDUSTRY.test(dash[2]!) ? { title: dash[1]!.trim(), note: dash[2]!.trim() } : { title: dash[1]!.trim(), company: dash[2]!.trim() }
  if (t.length > 120) t = `${t.slice(0, 117)}...`
  return { title: t }
}

/** "2. Lamoda - fashion tech маркетплейс, ссылка на вакансию" -> company Lamoda (a digest item without a role). */
function companyOfItem(line: string): string | undefined {
  const m = uni(/^\s*\d{1,2}[.)]\s*(?:\((?:закрыт\w*|closed)\)\s*)?([^-–—,:(]{2,50}?)\s+[-–—]\s+/i).exec(stripEmoji(line))
  return m && !hasRole(m[1]!) ? m[1]!.trim() : undefined
}

/** "Зарплата: по договорённости", "з/п обсуждается", "salary: negotiable". */
const NEGOTIABLE = uni(/(зарплат\w*|заработн\w* плат\w*|доход|оклад|з\/п|вознаграждени\w*|компенсаци\w*|salary|compensation)[^.\n]{0,20}?(по договор[её]нност\w*|обсуждается|по результатам собеседования|negotiable)/i)

/** "опыт ... от 5 лет", "опыт работы не менее 3-х лет", "5+ years of experience", "без опыта". */
export function findExperience(lines: string[]): Field<number> | undefined {
  for (const l of lines) {
    const n = norm(l)
    if (uni(/(без опыта|опыт не (требуется|обязателен|нужен)|no experience (required|needed))/i).test(n)) return field(0, l)
    // "5+ лет опыта", "от 3-х лет опыта" (years first) before "опыт ... от 5 лет" (years after).
    const before = uni(/(?:^|[^\d])(\d{1,2})\s*(?:[-–—]\s*\d{1,2}\s*)?(?:-?х|\+)?\s*(?:лет|года?)\s*(?:\S+\s*){0,2}?опыт(?!н)/i).exec(n)
    const after = uni(/опыт(?!н)\w*[^.;\n]{0,80}?(?:от|не менее|более|свыше|минимум|больше)?\s*(\d{1,2})(?:[,.]\d)?\s*(?:[-–—]\s*\d{1,2}\s*|до\s*\d{1,2}\s*)?(?:-?х|\+)?\s*(?:лет|года?|г\.)/i).exec(n)
    const en = /(\d{1,2})\+?\s*(?:-\s*\d{1,2}\s*)?years?(?:\s+of)?[^.;\n]{0,40}?experience|experience[^.;\n]{0,40}?(\d{1,2})\+?\s*years?/i.exec(n)
    const first = [before, after].filter((m): m is RegExpExecArray => !!m).sort((a, b) => a.index - b.index)[0]
    const v = Number(first?.[1] ?? en?.[1] ?? en?.[2] ?? NaN)
    if (Number.isFinite(v) && v >= 0 && v <= 30) return field(v, l)
  }
  return undefined
}

/** The text of a line without its links. */
function withoutLinks(l: Line): string {
  let t = l.text
  for (const k of l.links) t = t.replace(k.text, "")
  return t
}

/** "Сеть клиник Longevium ищет ...", "Команда Talients ищет ...": the capitalised name before the verb. */
const SEEKS = /(?:^|\s)([A-ZА-ЯЁ0-9][\p{L}\p{N}&.+_-]*(?:\s+[A-ZА-ЯЁ0-9][\p{L}\p{N}&.+_-]*){0,3})\s+(?:ищет|ищут|усиливает|расширяет|приглашает|открывает позицию)(?![\p{L}\p{N}])/u
export function companyFromSentence(text: string): string | undefined {
  const m = SEEKS.exec(stripEmoji(text))
  if (!m) return undefined
  const name = m[1]!.replace(/^(Команда|Компания|Группа|Сеть|Холдинг|Клиника|Банк)\s+/u, "").trim()
  if (!name || name.length < 2 || hasRole(name) || /^(Мы|Компания|Команда|Клиент|Заказчик|Наш\S*|Он|Она|Кто|Что)$/u.test(name)) return undefined
  return name
}

/** "Крупная федеральная компания": the employer described, not named. */
const DESCRIBED = uni(/^(крупн\w*|международн\w*|российск\w*|федеральн\w*|ведущ\w*|динамичн\w*|быстрорастущ\w*|известн\w*|лидер\w*|производствен\w*|розничн\w*|частн\w*|компания|группа компаний$|холдинг$|стартап)\b/i)

/** One to four capitalised words, no role, no city, no label, no sentence: a company name. */
function isCompanyLine(l: Line): boolean {
  const t = stripEmoji(l.text).replace(/[.]$/, "")
  if (t.length < 2 || t.length > 40 || /[:!?;,]|\s&\s/.test(t) || l.links.length) return false
  const words = t.split(/\s+/)
  if (words.length > 4 || !/^["«A-ZА-ЯЁ0-9]/.test(t)) return false
  if (hasRole(t) || INDUSTRY.test(t) || findCity([t]) || findFormat([t]) || labelOf(t) || uni(/^(требовани|обязанност|услови|задач|навык|должностн)/i).test(t)) return false
  // A sentence starts with a pronoun or verb: "Мы растём", "Ищем ...".
  return !uni(/^(мы|наш|ищем|ищу|компания ищет|в команду|требуется|нужен|нужна|локация|опыт|задачи)\b/i).test(t)
}

// --- the whole part -------------------------------------------------------------------------

export function extractFields(lines: Line[], opts: { ownChannel?: string } = {}): Extracted {
  const out: Extracted = { about: [], requirements: [], responsibilities: [], conditions: [] }
  const texts = lines.map((l) => l.text)
  const contactLines: Line[] = []
  let section: Section | null = null

  let titleLine =
    lines.find(isTitleLine) ??
    (lines[0] && (isLookingTitle(lines[0]) || (hasRole(lines[0].text) && !isHeading(lines[0].text))) ? lines[0] : undefined) ??
    // A slogan first, the role in "Ищу Исполнительного директора, который ..." a few lines below.
    lines.slice(0, 6).find(isLookingTitle)
  // "Ищу #финансовый_аналитик" over "Финансовый менеджер-аналитик": the line below names the role in full.
  const below = titleLine && /#/.test(titleLine.text) ? lines[lines.indexOf(titleLine) + 1] : undefined
  if (below && below.text.length <= 80 && hasRole(below.text) && !labelOf(below.text)) titleLine = below
  let companyLine: Line | undefined
  if (titleLine) {
    let raw = titleLine.boldLead && hasRole(titleLine.boldLead) ? titleLine.boldLead : titleLine.text
    // An announcement line carries its link as a bare URL: not part of the title.
    for (const k of titleLine.links) if (/^https?:\/\//i.test(k.text) || (k.text && raw.trimEnd().endsWith(k.text))) raw = raw.replace(k.text, "")
    raw = raw.replace(/[\s\-–—:]+$/u, "")
    const { title, company, note } = splitTitle(raw)
    // "(Нижний Новгород)" at the end of a title is the city, read again below.
    const shown = title.replace(/\s*\(([^()]{2,40})\)\s*$/u, (m, inner: string) => (findCity([inner]) ? "" : m))
    // After "Вакансия:" the title is the role whatever its words ("Senior Executive Search Consultant").
    if (hasRole(shown) || /^\W*(вакансия|vacancy)\s*[:\-–—!]/i.test(stripEmoji(titleLine.text))) out.title = field(shown, titleLine.text)
    if (note) out.employer_note = field(note, titleLine.text)
    // A short line right under the title, like "Ренессанс страхование", is the company.
    const next = lines[lines.indexOf(titleLine) + 1]
    if (!company && next && isCompanyLine(next)) {
      const name = stripEmoji(next.text).replace(/[.]$/, "")
      if (DESCRIBED.test(name)) out.employer_note ??= field(name, next.text)
      else out.company = field(name, next.text)
      companyLine = next
    }
    const itemCompany = company ?? (hasRole(title) ? undefined : companyOfItem(titleLine.text))
    if (itemCompany) out.company = field(itemCompany, titleLine.text)
  } else if (lines[0]) {
    const company = companyOfItem(lines[0].text)
    if (company) out.company = field(company, lines[0].text)
  }

  let sawSection = false
  for (const l of lines) {
    if (l === titleLine || l === companyLine) continue
    const lab = labelOf(l.text, l.boldLead === l.text)
    if (lab) {
      // A field line ("Локация: Дубай") does not end the intro; a section heading does.
      if (["about", "responsibilities", "requirements", "conditions", "contact"].includes(lab.label)) sawSection = true
      section = null
      const v = clean(lab.value)
      switch (lab.label) {
        case "company":
          // "Компания: производственная структура в рамках холдинга" describes, it does not name.
          if (v && (/^[a-zа-яё]/.test(v) || INDUSTRY.test(v) || DESCRIBED.test(v) || v.split(/\s+/).length > 4)) out.employer_note ??= field(v, l.text)
          else if (v && !out.company) out.company = field(v, l.text)
          break
        case "title":
          if (v && !out.title) out.title = field(splitTitle(v).title, l.text)
          break
        case "level":
          if (v) out.level = field(v, l.text)
          break
        case "contact":
          contactLines.push(l)
          break
        case "salary": {
          const s = parseSalary(l.text, true)
          if (s && !out.salary) out.salary = field(s, l.text)
          break
        }
        case "city": {
          const c = findCity([l.text])
          if (c && !out.city) Object.assign(out, c)
          break
        }
        case "employment": {
          const e = findEmployment([l.text]) ?? (/^полн/i.test(v) ? field("FULL_TIME" as const, l.text) : /^(частичн|неполн)/i.test(v) ? field("PART_TIME" as const, l.text) : undefined)
          if (e) out.employment = e
          break
        }
        case "format":
          break
        default:
          if (v) out[lab.label].push(field(v, l.text))
          else section = lab.label
      }
      continue
    }
    // A contact line (an e-mail, a @name) ends a list and is never an item of it.
    if (l.links.length && stripEmoji(withoutLinks(l)).length < 12) {
      section = null
      continue
    }
    if (section) {
      const bullets = out[section].some((f) => BULLET.test(f.quote ?? ""))
      // After a bulleted list, a plain paragraph is the outro, not one more item.
      if (bullets && !BULLET.test(l.text)) section = null
      else if (BULLET.test(l.text) || section === "about" || out[section].length < 12) {
        const v = clean(l.text)
        if (v) out[section].push(field(v, l.text))
        continue
      }
    }
    // The paragraphs between the title and the first section tell about the company and the role.
    if (!sawSection && !section && titleLine && lines.indexOf(l) > lines.indexOf(titleLine) && l.text.length >= 30 && !l.links.length && !BULLET.test(l.text)) {
      out.about.push(field(stripEmoji(l.text), l.text))
    }
  }

  out.salary ??= (() => {
    for (const t of texts) {
      const s = parseSalary(t)
      if (s) return field(s, t)
    }
    return undefined
  })()
  if (!out.city) {
    const c = findCity(texts)
    if (c) Object.assign(out, c)
  }
  const format = findFormat(texts)
  if (format) out.format = format
  if (format?.value === "REMOTE" && !out.country) {
    const rc = findRemoteCountry(texts)
    if (rc) out.country = rc
  }
  if (!out.employment) {
    const employment = findEmployment(texts)
    if (employment) out.employment = employment
  }
  if (!out.company) {
    for (const l of [...out.about.map((a) => a.quote ?? a.value), ...texts.slice(0, 4)]) {
      const c = companyFromSentence(l)
      if (c) {
        out.company = field(c, l)
        break
      }
    }
  }
  if (!out.salary) {
    const t = texts.find((x) => NEGOTIABLE.test(x))
    if (t) out.salary_note = field("по договорённости", t)
  }
  const exp = findExperience(texts)
  if (exp) out.experience = exp
  const closed = findClosed(texts)
  if (closed) out.closed = closed
  const apply = findApply(lines, contactLines, opts.ownChannel)
  if (apply) out.apply = apply
  return out
}
