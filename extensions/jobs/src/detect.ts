/**
 * Which posts are vacancies, and where one vacancy ends and the next begins.
 *
 * Ads are left out by SeoMeow's own marks, like the other extensions: `moderation` ADS (found
 * automatically) and USER_ADS (marked by hand); posts hidden by moderation (TERMS_VIOLATION) too.
 * A post is a vacancy post when it scores enough signals (a vacancy hashtag or tag, the word
 * "вакансия", "ищем", sections like "Требования", a salary, a CV/contact line). Digest posts with
 * several vacancies are split at separator lines (___, ---) and at role lines (a bold role at the
 * start of a line, "Вакансия: ...", a numbered item); a part becomes a vacancy only if it has a role
 * or an application link next to vacancy words, so the intro and the "send me your CV" outro drop out.
 */
import type { PostDetails } from "@seomeow/sdk"

import { type Line, norm, stripEmoji, uni } from "./text.js"

export type Exclusion = "ad" | "hidden" | null

export function exclusion(p: Pick<PostDetails, "moderation">): Exclusion {
  const types = new Set((p.moderation ?? []).map((m) => m.type))
  if (types.has("ADS") || types.has("USER_ADS")) return "ad"
  if (types.has("TERMS_VIOLATION")) return "hidden"
  return null
}

/** Tags that mark vacancy posts (slugs are transliterated: vakansiya, vakansii, job, hiring...). */
export const VACANCY_TAG = /^(vakansi|vacanc|jobs?$|job-|hiring|nayom|naym|ishchem|rabota$)/i
const VACANCY_HASHTAG = uni(/#(вакансия|вакансии|ваканси[ия]_?\w*|vacancy|vacancies|job|jobs|hiring|работа|ищем)\b/i)

/** Role words: a line with one of them can be a vacancy title. */
const ROLE = uni(
  /(менеджер|\bmanager|продакт|product (owner|manager|lead|director|designer|analyst)|head of|owner|оунер|\blead\b|\bлид\b|тимлид|team ?lead|директор|director|\b(ceo|cfo|cio|cto|coo|cmo|cpo|cco|cdo|chro|cso|cro|ciso|cdto|cbo|hrd|hrbp)\b|начальник|заместител|deputy|chief|managing|лидер\w* по|партн[её]р|partner|ресечер|researcher|супервайзер|supervisor|управляющ|заведующ|юрисконсульт|экономист|финансист|контрол[её]р|технолог|\bмеханик|\bэлектрик|сварщик|\bврач|медсестр|руководител|разработчик|developer|engineer|\bинженер|программист|дизайнер|designer|\bаналитик|analyst|маркетолог|marketer|\bsmm\b|копирайтер|\bредактор|editor|тестировщик|\bqa\b|devops|\bsre\b|архитектор|architect|рекрутер|recruiter|consultant|officer|бухгалтер|юрист|lawyer|продаж|sales|\baccount|\bконсультант|\bоператор|\bассистент|assistant|стаж[её]р|стажировк|intern|\bспециалист|specialist|frontend|backend|fullstack|front-end|back-end|android|\bios\b|data scientist|\bml\b|scrum|agile coach|владел\w* продукта|проджект|\bproject|преподавател|teacher|\bучитель|\bбариста|\bповар|трейдер|trader|\bдилер\b|dealer|брокер|broker|телохранител|охранник|bodyguard|\bкурьер|\bводител|\bадминистратор|\bкоординатор|coordinator|продюсер|producer|\bавтор|writer|модератор|support (engineer|manager|specialist)|специалист\w* поддержк|\bнян[яиюе]|гувернант|гувернер|режисс[её]р|корреспондент|журналист|\bведущ(?:ий|его|ая|ую) (?:на|для|в|программ|проект|ролик|подкаст)|монтаж[её]р|научн\w* сотрудник|переводчик|домработниц|воспитател|компаньон|пресс-секретар|торгов\w* представител|\bагент\b|райтер|сейлз|\bpr\b|\bдоктор|испытател|химик\b|физик\b)/i,
)

export function hasRole(s: string): boolean {
  return ROLE.test(s)
}

/** Signals that a post is about a job opening. Returns the score and what was found. */
export function vacancyScore(text: string, tagSlugs: string[] = []): { score: number; signals: string[] } {
  const t = norm(text)
  const signals: string[] = []
  const add = (name: string, w: number, ok: boolean) => {
    if (ok) signals.push(name)
    return ok ? w : 0
  }
  let s = 0
  s += add("vacancy tag", 3, tagSlugs.some((x) => VACANCY_TAG.test(x)) || VACANCY_HASHTAG.test(text))
  s += add("word вакансия", 2, uni(/ваканси|vacanc|we('| a)re hiring|\bhiring\b|open position|открыта позиция/).test(t))
  s += add("looking for", 1, /(ищем|ищу|ищет|в работе поиск|требуется|требуются|нужен|нужна|в команду|усиливаем команду|we('| a)re looking for|looking for|join our team|присоединяйся)/.test(t))
  const sections = [
    /требования|requirements|ожидаем|мы ждем|must have|что критично|что для нас важно|нам важно/,
    /обязанности|задачи|зон\S* ответственности|чем предстоит заниматься|функционал|о роли|responsibilities|what you('| wi)ll do/,
    /условия|мы предлагаем|что предлагаем|we offer|benefits/,
    uni(/зарплат|з\/п|\bзп\b|оклад|вилка|salary|компенсац|₽|\$\s?\d|\d\s?(₽|руб|usd|eur|€)/),
    uni(/резюме|\bcv\b|откликн|отклик|apply|контакт/),
  ].filter((r) => r.test(t)).length
  s += add(`sections ${sections}`, Math.min(sections, 3), sections > 0)
  s += add("role", 1, hasRole(text))
  // Events, salary reviews and courses talk about vacancies without offering one.
  s -= add("not an offer", 2, uni(/митап|meetup|вебинар|конференц|доклад|регистрац\w* (по ссылке|открыт)|медиан\w* зарплат|аналитик\w* (зарплат|рынка)|исследовани\w* (рынка|зарплат)|интенсив|курс (по|для)/).test(t.slice(0, 400)))
  return { score: s, signals }
}

export const VACANCY_THRESHOLD = 4

const SEPARATOR = /^[\s_\-—–=*~•.·]{3,}$/u

/** "Три вакансии для продактов", "Зарплаты продактов в 2026", "Регулярная рубрика": headings, not vacancies. */
const HEADING = uni(
  /^(две|два|три|четыре|пять|шесть|семь|несколько|подборк\w*|зарплат\w*|итоги|как|почему|что|топ|исследован\w*|опрос|рынок|обзор|совет\w*|ошибк\w*|новост\w*|дайджест|рубрик\w*|регулярн\w*|про)\b|ваканси[ийя]\s*[:!]?\s*(для|от)\b/i,
)

/**
 * The first line of an article, a case or a team story, not of a vacancy: a question, a number list
 * ("10 выводов"), "Кейс:", "Кто создает", trends, research, ratings. Checked on a post's first line.
 */
const ARTICLE = uni(
  /^(о|об)\s|^(кейс|кто созда\w*|итоги|топ|рынок труда|цифр\w* месяца|концепци\w*|как|почему|зачем|что (происходит|такое|делать)|медленн\w*|инвестици(?:и|я|й|ям|ях)\b|карьерн\w* консультаци\w*|друзья, (мы|у нас (хорош|нов))|с наступающ\w*|поздравля\w*|\d+\s+(ключев|главн|вывод|сценари|тренд|правил|ошиб|причин|способ|шаг|навык|рол))|\bтренд|\bвывод\w* о\b|\bисследовани|\bрейтинг|\bпрогноз|\bvs\b|\bрепорт|\bотч[её]т(а|ы|ов)?\b/i,
)

/** News about someone ("Бухгалтер уволилась ...", "отсудил", "восстановили в должности") and volunteer programmes. */
const NEWS = uni(/\b(уволил(ась|ся|и)?|уволен\w*|отсудил\w*|восстановил\w* в должност\w*|как стало известно|волонт[её]р\w*)\b/i)

export function isArticleHeading(text: string): boolean {
  const t = stripEmoji(text).replace(/^[^\p{L}\p{N}]+/u, "").trim()
  if (/^(вакансия|vacancy)\b/i.test(t)) return false
  // "Друзья, мы в активных поисках ...", "мы будем рады, если к нашей команде присоединятся ...": hiring.
  if (/в (активн\w+ )?поиск\w* (?!работы)|\bищ(ем|у|ет)\b|присоедин\w+|требу(ется|ются)/i.test(t)) return false
  return t.endsWith("?") || ARTICLE.test(t) || NEWS.test(t)
}

/** A line of hashtags only ("#вакансия", "#понедельничное #cfo"): the post's tags, not its first line. */
export function isHashtagLine(l: Pick<Line, "text">): boolean {
  return /^\s*(#[\p{L}\p{N}_]+[\s,]*)+$/u.test(stripEmoji(l.text))
}

export function isHeading(text: string): boolean {
  return HEADING.test(stripEmoji(text).replace(/^[^\p{L}]+/u, ""))
}

/** A link that can lead to a vacancy: a page with a path (not a bare domain, not a @name: t.me needs a post). */
export const vacancyLink = (href: string) => {
  try {
    const u = new URL(href)
    if (u.protocol === "mailto:") return true
    const segments = u.pathname.split("/").filter(Boolean)
    return u.hostname === "t.me" ? segments.length >= 2 : segments.length >= 1
  } catch {
    return false
  }
}

/** The text of a line without its bare URLs ("Тут подробнее https://telegra.ph/Vakansiya-Product-Owner" has no role). */
export function withoutUrls(l: Line): string {
  let t = l.text
  for (const k of l.links) if (/^https?:\/\//i.test(k.text) || k.text.includes("/")) t = t.replace(k.text, " ")
  return stripEmoji(t)
}

/** "Друзья, у нас в работе поиск ...", "Ищем ...": the role follows. */
export const LOOKING_LEAD = uni(/^(друзья,?\s*)?(у нас в работе поиск|в работе поиск|мы ищем|ищем|ищу|команда \S+ ищет)\s+/i)

/** "Ищем X" / "У нас в работе поиск X" opens a vacancy only as the first line of a part: inside a vacancy it is a sentence. */
export function isLookingTitle(l: Line): boolean {
  // "Ищу #финансовый_аналитик": the role as a hashtag.
  const text = stripEmoji(l.text).replace(/#([\p{L}\p{N}_]+)/gu, (_, w: string) => w.replace(/_/g, " "))
  return LOOKING_LEAD.test(text) && hasRole(text.replace(LOOKING_LEAD, "").split(/[.:!,]/)[0]!)
}

/** A line that opens a vacancy: "Вакансия: X", a bold role not followed by ":", a numbered item, "Role в Company - link". */
export function isTitleLine(l: Line): boolean {
  const text = stripEmoji(l.text)
  if (isHeading(text)) return false
  if (/^(вакансия|vacancy|ищем|ищу|hiring)\s*[:\-–—!]/i.test(text)) return true
  // An announcement line: a role and a link to the vacancy elsewhere ("Senior PM в ITM https://...").
  const bare = withoutUrls(l)
  if (bare.length <= 200 && hasRole(bare) && hasRole(bare.split(":")[0]!) && l.links.some((k) => k.kind !== "email" && vacancyLink(k.href))) return true
  const lead = stripEmoji(l.boldLead)
  // A bold sentence ("Очень важен опыт работы ... HRD.") is emphasis, not a title.
  const sentence = /[.!]\s+\S/.test(lead) || lead.split(/\s+/).length > 16
  // "CEO с опытом в FMCG: производство ..." is a title with a description after the colon.
  const beforeColon = lead.split(":")[0]!
  const colonTitle = lead.includes(":") && hasRole(beforeColon) && beforeColon.split(/\s+/).length >= 2
  if (lead && lead.length <= 180 && !sentence && (colonTitle || (!lead.includes(":") && !text.slice(lead.length).trimStart().startsWith(":"))) && hasRole(colonTitle ? beforeColon : lead)) {
    // A bold label like "Уровень человека: ..." is a field, not a title.
    return !/^(уровень|продукт|сегмент|задача|текущая|контакт|формат|зарплата|требования|обязанности|условия)/i.test(lead)
  }
  // A numbered item opens a vacancy only in a digest: a role in it, or a link to "the vacancy".
  // "2. Разумные знание бухгалтерского учета, ..." is a requirement: a sentence, the role word deep inside.
  if (/^\s*\d{1,2}[.)]/.test(l.text)) {
    const item = bare.replace(/^\s*\d{1,2}[.)]\s*/, "").trim()
    const sentence = /[.;]$/.test(item) || item.split(/\s+/).length > 14
    return (!sentence && hasRole(item.split(/[,(]/)[0]!)) || (l.links.some((k) => vacancyLink(k.href)) && /ваканс|vacanc|position|позици/i.test(text))
  }
  return false
}

export interface Block {
  lines: Line[]
  text: string
}

/** Splits a post into parts, one per vacancy candidate (one part for a single-vacancy post). */
export function splitBlocks(lines: Line[]): Block[] {
  const chunks: Line[][] = [[]]
  for (const l of lines) {
    if (SEPARATOR.test(l.text)) {
      chunks.push([])
      continue
    }
    chunks[chunks.length - 1]!.push(l)
  }
  const blocks: Line[][] = []
  for (const chunk of chunks) {
    if (!chunk.length) continue
    const titles = chunk.filter((l, i) => isTitleLine(l) || (i === 0 && isLookingTitle(l))).length
    if (titles <= 1) {
      blocks.push(chunk)
      continue
    }
    let cur: Line[] = []
    for (const l of chunk) {
      // A new title closes the previous vacancy (or the intro before the first title).
      if (isTitleLine(l) && cur.length) {
        blocks.push(cur)
        cur = []
      }
      cur.push(l)
    }
    if (cur.length) blocks.push(cur)
  }
  return blocks.map((ls) => ({ lines: ls, text: ls.map((l) => l.text).join("\n") }))
}

/**
 * A part is a vacancy when it has a role line, or an application link next to vacancy words, and
 * at least one more signal (a section, a salary, a contact, a company, the post's vacancy tag).
 */
export function isVacancyBlock(b: Block, postSignal: boolean): boolean {
  const t = norm(b.text)
  const first = stripEmoji(b.lines[0]?.text ?? "")
  const shortFirst = first.length <= 160 && !/[.!?]\s+\S|\?$/.test(first)
  // "Ищу Исполнительного директора, который ..." under a slogan: the role is in that sentence.
  const role = b.lines.some(isTitleLine) || b.lines.slice(0, 6).some(isLookingTitle) || (shortFirst && hasRole(first) && !isHeading(first))
  const link = b.lines.some((l) => l.links.length > 0)
  const vacancyWords = /ваканс|vacanc|ищем|ищу|ищет|требуется|hiring|looking for/.test(t)
  // Without a role line, only a link that itself names the vacancy ("ссылка на вакансию"), or a numbered digest item with one.
  const itemLink = b.lines.some((l) => l.links.some((k) => vacancyLink(k.href) && (/ваканс|vacanc|position|позици|отклик|apply/i.test(k.text) || (/^\s*\d{1,2}[.)]/.test(l.text) && /ваканс|vacanc/i.test(l.text)))))
  if (!role && !itemLink) return false
  let more = 0
  if (/требования|обязанности|задачи|чем предстоит|условия|предлагаем|уровень|requirements|responsibilities|we offer/.test(t)) more++
  if (uni(/зарплат|з\/п|\bзп\b|оклад|вилка|salary|₽|\$\s?\d|\d\s?(₽|руб|usd|eur|€)/).test(t)) more++
  if (link) more++
  if (vacancyWords) more++
  if (postSignal) more++
  return more >= 1 && (role || more >= 2)
}
