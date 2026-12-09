/**
 * One post in, its vacancies out: split into parts, extract each part by the rules, ask the model
 * (when there is one) and keep only what the post backs, then the template description, the dates
 * and the status (open, closed by the post, stale after valid_days).
 */
import { type PostDetails, postUrl } from "@seomeow/sdk"

import { hasRole, isArticleHeading, isHashtagLine, isLookingTitle, isTitleLine, isVacancyBlock, splitBlocks, VACANCY_TAG, VACANCY_THRESHOLD, vacancyScore } from "./detect.js"
import { extractFields, roleTitle, type Extracted } from "./extract.js"
import { ConfigError, mergeReply, type Provider } from "./model.js"
import { toLines, uni } from "./text.js"
import type { Job, JobStatus, Salary, WorkFormat } from "./types.js"

export interface JobContext {
  blog: string
  channelName: string
  /** The channel's Telegram username: its own @mention is not an application contact. */
  channelUsername?: string
  /** The channel's own description: a channel that says it publishes vacancies makes every post a candidate. */
  channelAbout?: string
  /** The address of a post (the blog's /post/<slug>, or t.me/<channel>/<id>). */
  postUrl?: (slug: string) => string
  provider: Provider
  validDays: number
  now: Date
}

export interface PostResult {
  slug: string
  vacancy: boolean
  score: number
  signals: string[]
  jobs: Job[]
  errors: string[]
}

const FORMAT_RU: Record<WorkFormat, string> = { REMOTE: "удалённо", HYBRID: "гибрид", OFFICE: "в офисе" }
const PERIOD_RU = { HOUR: "в час", DAY: "в день", MONTH: "в месяц", YEAR: "в год" } as const
const CURRENCY_SIGN: Record<string, string> = { RUB: "₽", USD: "$", EUR: "€", KZT: "₸", GBP: "£" }

export function formatRu(f: WorkFormat): string {
  return FORMAT_RU[f]
}

const money = (n: number) => n.toLocaleString("ru-RU").replace(/ /g, " ")

export function salaryText(s: Salary): string {
  const cur = s.currency ? ` ${CURRENCY_SIGN[s.currency] ?? s.currency}` : ""
  const range = s.min !== undefined && s.max !== undefined ? (s.min === s.max ? money(s.min) : `${money(s.min)} - ${money(s.max)}`) : s.min !== undefined ? `от ${money(s.min)}` : `до ${money(s.max!)}`
  const tax = s.gross === true ? ", до вычета налогов" : s.gross === false ? ", на руки" : ""
  return `${range}${cur} ${PERIOD_RU[s.period]}${tax}${s.currency ? "" : " (валюта в посте не указана)"}`
}

/** The description without a model: only the fields that were found, in plain sentences. */
export function templateDescription(f: Extracted): string {
  const parts: string[] = []
  const who = f.title?.value ?? "Вакансия"
  const at = f.company ? ` в ${f.company.value}` : f.employer_note ? ` ${f.employer_note.value}` : ""
  parts.push(`${who}${at}${f.level ? ` (уровень: ${f.level.value})` : ""}.`.replace(/\.\.$/, "."))
  const where = [f.city?.value ?? "", f.format ? FORMAT_RU[f.format.value] : ""].filter(Boolean)
  if (where.length) parts.push(`${where.join(", ").replace(/^./, (c) => c.toUpperCase())}.`)
  if (f.salary) parts.push(`Зарплата: ${salaryText(f.salary.value)}.`)
  if (f.about[0]) parts.push(f.about[0].value.replace(/([^.!?])$/, "$1."))
  if (f.responsibilities.length) parts.push(`Задачи: ${f.responsibilities.slice(0, 3).map((r) => r.value.replace(/[.;]$/, "")).join("; ")}.`)
  if (f.requirements.length) parts.push(`Важно: ${f.requirements.slice(0, 3).map((r) => r.value.replace(/[.;]$/, "")).join("; ")}.`)
  return parts.join(" ")
}

const TRANSLIT: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" }

export function slugify(s: string, max = 48): string {
  const t = [...s.toLowerCase()].map((c) => TRANSLIT[c] ?? c).join("").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  return t.length > max ? t.slice(0, max).replace(/-[^-]*$/, "") : t
}

/** A blog slug is readable already; a Telegram message id (566) gets the role: 566-finansovyy-direktor. */
export function jobId(slug: string, part: number, title?: string): string {
  const base = /^\d+$/.test(slug) && title ? `${slug}-${slugify(title)}` : slug
  return part ? `${base}-${part}` : base
}

export function statusOf(closed: boolean, validThrough: string, now: Date): JobStatus {
  if (closed) return "closed"
  return Date.parse(validThrough) < now.getTime() ? "stale" : "open"
}

/** Words of an article about hiring rather than a vacancy, looked for in a post's first lines. */
const ARTICLE_CUE = uni(/рын(?:ок|ке|ка|ком) труда|соискател|работодател(?:и|ей|ям)\b|исследовани|\bопрос|\bобъявил\w* о\b|по данным|статистик|\bвидео\b|youtu\.?be|из жизни|лайфхак|читайте про|напишу о|#новости|названы самые|(?:^|\n)[^\p{L}\p{N}]*про\s|\bсовет(?:ы|ов|ам)?\b|как (?:найти|стать|пройти|составить|искать)|что важно знать|в поисках работы|войти в|премия|научн(?:ая|ой) школ/iu)

/** A hiring sign in a post's first lines: "ищем", "требуется", "нужен", "в поисках", "вакансия", "открыта позиция". */
const HIRING_HEAD = uni(/\b(ищем|ищу|ищет|ищут|требуется|требуются|нужен|нужна|нужны|в (активн\w+ )?поиск\w+|(открыт\w*|нов\w*|интересн\w*) (позици|ваканси)\w*|ваканси[яи]\s*[:—-]|^\P{L}*ваканси[яи]\b|присоедин\w+|приглаша\w+ на (работу|позици)|looking for|hiring)\b/imu)

/** A post this sure is a vacancy even when its lines do not split into vacancy blocks. */
const STRONG_SCORE = 6

const stripLead = (t: string) => t.replace(/^[^\p{L}#]+/u, "")

export async function jobsFromPost(post: PostDetails, ctx: JobContext): Promise<PostResult> {
  // Links to the channel itself (its posts, its blog) are never a vacancy or a contact.
  const own = ctx.channelUsername?.toLowerCase()
  const isOwn = (href: string) => {
    const h = href.toLowerCase()
    // Its posts on t.me, its blog, and the same name elsewhere (max.ru/<name>, vk.com/<name>).
    const last = h.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop()
    return (!!own && (h === `https://t.me/${own}` || h.startsWith(`https://t.me/${own}/`) || last === own)) || h.startsWith(`${ctx.blog.toLowerCase().replace(/\/+$/, "")}/`)
  }
  // @names the channel lists in its own description (its HR agency, its career service) are its own too.
  const aboutNames = new Set([...(ctx.channelAbout ?? "").matchAll(/@([A-Za-z0-9_]{4,64})/g)].map((m) => `https://t.me/${m[1]!.toLowerCase()}`))
  const all = toLines(post.content).map((l) => ({ ...l, links: l.links.filter((k) => !isOwn(k.href) && !aboutNames.has(k.href.toLowerCase())) }))
  const text = all.map((l) => l.text).join("\n")
  // "#вакансия" on its own line above the post counts as a signal, but the post starts after it.
  const lead = all.findIndex((l) => !isHashtagLine(l))
  const lines = lead > 0 ? all.slice(lead) : all
  const tagSlugs = (post.tags ?? []).map((t) => t.slug)
  const scored = vacancyScore(`${post.title ?? ""}\n${text}`, tagSlugs)
  // A channel that says it publishes vacancies ("Топ вакансии для руководителей"): every post is a candidate.
  const channelSignal = uni(/ваканси|vacanc|\bjobs?\b|hiring|подбор персонала|рекрутинг|headhunt|executive search/i).test(`${ctx.channelName}\n${ctx.channelAbout ?? ""}`)
  // The first line is a role ("Финансовый директор | CFO"), and the post gives a way to reach someone.
  const titleRole = !!lines[0] && (isTitleLine(lines[0]) || isLookingTitle(lines[0])) && !isArticleHeading(lines[0].text)
  // An e-mail or a person's @name (masked ones too, src/redact.ts); a link to someone's post (t.me/x/123) is a source, not a contact.
  const contact = lines.some((l) => l.links.some((k) => k.kind === "email" || (k.kind === "telegram" && /^https:\/\/t\.me\/(?:[A-Za-z0-9_•]|%E2%80%A2)+\/?$/i.test(k.href))))
  const extra: [string, boolean][] = [["vacancy channel", channelSignal], ["title role", titleRole], ["contact", contact]]
  const score = scored.score + (channelSignal ? 2 : 0) + (titleRole ? 1 : 0) + (contact ? 1 : 0)
  const signals = [...scored.signals, ...extra.filter(([, ok]) => ok).map(([n]) => n)]
  const result: PostResult = { slug: post.slug, vacancy: false, score, signals, jobs: [], errors: [] }
  if (score < VACANCY_THRESHOLD) return result
  // An internship programme with no role named and no work described ("Стажировка в ВТБ. Банк приглашает
  // студентов ..."): an announcement for students, not a vacancy.
  const programme = uni(/^(оплачиваем\w* |летн\w* |удал[её]нн\w* )*#?стажировк/i).test(stripLead(lines[0]?.text ?? "")) && !hasRole(text.replace(uni(/стаж[её]р\w*|стажировк\w*|intern\w*/gi), "")) && !uni(/что делать|обязанност|\bзадачи\b|\bищ(ет|ем|ут)\b/i).test(text)
  if (programme) {
    result.signals = [...signals, "internship programme"]
    return result
  }
  // An article, a case or a team story starts like one: its first line decides.
  const taggedPost = tagSlugs.some((s) => VACANCY_TAG.test(s)) || signals.includes("vacancy tag")
  if (lines[0] && (isArticleHeading(lines[0].text) || ARTICLE_CUE.test(lines[0].text)) && !taggedPost) {
    result.signals = [...signals, "article heading"]
    return result
  }
  const postSignal = channelSignal || tagSlugs.some((s) => VACANCY_TAG.test(s)) || signals.includes("vacancy tag") || signals.includes("word вакансия")
  let blocks = splitBlocks(lines).filter((b) => isVacancyBlock(b, postSignal))
  // A post tagged #вакансия whose title is a slogan ("Готов управлять проектом страны?"): keep it whole, do not lose it.
  const tagged = tagSlugs.some((s) => VACANCY_TAG.test(s)) || signals.includes("vacancy tag")
  // A post with a role and a hiring sign ("ищем", "вакансия", a contact) whose lines did not split into
  // vacancy blocks (a prose post, a list of roles under one header): keep it whole as one vacancy.
  // Not for an article about hiring (the labour market, advice to job seekers, a story), nor for a bare
  // header ("#дубай #вакансии", "Подборка вакансий" over pictures): a whole post needs a body.
  const head = lines.slice(0, 3).map((l) => l.text).join("\n")
  const body = lines.map((l) => l.text.replace(/#[\p{L}\p{N}_]+/gu, "")).join(" ").replace(/\s+/g, " ").trim()
  const hiringHead = HIRING_HEAD.test(head) || (!!lines[0] && (isLookingTitle(lines[0]) || (isTitleLine(lines[0]) && hasRole(lines[0].text))))
  const strong = score >= STRONG_SCORE && signals.includes("role") && (signals.includes("looking for") || signals.includes("word вакансия") || contact) && (hiringHead || (contact && hasRole(head))) && !ARTICLE_CUE.test(head)
  // A tagged post is checked by its first line only (its body may mention "соискатель", "видео").
  if (!blocks.length && (strong || (tagged && !ARTICLE_CUE.test(lines[0]?.text ?? ""))) && lines.length && body.length >= 60) blocks = [{ lines, text: lines.map((l) => l.text).join("\n") }]
  // A short card: "Няня в Монако / от 520 000 руб. / Откликнуться здесь" (the link was behind the words).
  const card = lines.length <= 5 && lines[0]!.text.length <= 120 && lines.some((l) => /^отклик(нуться|айтесь)\b/i.test(l.text.trim())) && lines.some((l) => /\d[\d\s]*(руб|₽|\$|€|usd|eur)/i.test(l.text))
  if (!blocks.length && card) blocks = [{ lines, text: lines.map((l) => l.text).join("\n") }]
  if (!blocks.length) return result
  result.vacancy = true
  const postedAt = post.createdAt
  const validThrough = new Date(Date.parse(postedAt) + ctx.validDays * 86_400_000).toISOString()
  const tags = (post.tags ?? []).map((t) => t.displayName.replace(/^#/, "")).filter((t) => t && !/^ваканси/i.test(t))
  for (const [i, b] of blocks.entries()) {
    let fields = extractFields(b.lines, { ownChannel: ctx.channelUsername })
    // A post taken whole may have no title line: name the role from its sentences.
    if (!fields.title) {
      const role = roleTitle(b.lines)
      if (role) fields = { ...fields, title: role }
    }
    let description: string | undefined
    const warnings: string[] = []
    let extractor = "rules"
    if (!ctx.provider.demo) {
      try {
        const reply = await ctx.provider.extract(b.text, { channel: ctx.channelName, postTitle: post.title ?? "" })
        if (reply) {
          const merged = mergeReply(fields, reply, b.text, b.lines.flatMap((l) => l.links.map((k) => k.href)))
          fields = merged.fields
          description = merged.description
          warnings.push(...merged.warnings)
          extractor = `rules + ${ctx.provider.id}:${ctx.provider.model}`
        }
      } catch (e) {
        if (e instanceof ConfigError) throw e
        result.errors.push(`${post.slug} part ${i + 1}: ${(e as Error).message}`)
        warnings.push(`model failed, rules only: ${(e as Error).message}`)
      }
    }
    const status = statusOf(!!fields.closed, validThrough, ctx.now)
    result.jobs.push({
      id: jobId(post.slug, blocks.length > 1 ? i + 1 : 0, fields.title?.value),
      post: { slug: post.slug, url: ctx.postUrl ? ctx.postUrl(post.slug) : postUrl(ctx.blog, post.slug), title: post.title ?? "", created_at: postedAt },
      ...fields,
      tags,
      posted_at: { value: postedAt, source: "post_date" },
      valid_through: { value: validThrough, source: "settings" },
      status,
      description: description ? { text: description, source: "model" } : { text: templateDescription(fields), source: "template" },
      extractor,
      warnings,
      source_text: b.text,
    })
  }
  return result
}

/** The title to show: the role, else "Вакансия: <company>", else the post title. */
export function displayTitle(j: Job): string {
  return j.title?.value ?? (j.company ? `Вакансия: ${j.company.value}` : j.post.title || "Вакансия")
}
