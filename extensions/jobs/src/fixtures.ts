/**
 * Offline mode: the public API of a made-up vacancy channel (demo-jobs.seomeow.com), so the whole
 * flow and the tests run with no network. Posts: one full vacancy (Moscow, hybrid, salary in
 * roubles, sections, an e-mail), a digest with two vacancies split by "___" (remote in Russia with a
 * dollar salary; St Petersburg office), an ad that looks like a vacancy (ADS), a career-advice post
 * that is not a vacancy, a vacancy the post marks closed, an old vacancy (stale after 30 days) and a
 * post hidden by moderation.
 */
import type { ContentNode, PostDetails, PostItem, PublicChannelTag } from "@seomeow/sdk"

export const FIXTURE_BLOG = "https://demo-jobs.seomeow.com"
export const FIXTURE_TG = "demo_jobs_channel"
/** "Today" for the fixtures: the 2026-09 vacancy is stale, the November ones are open. */
export const FIXTURE_NOW = new Date("2026-12-08T12:00:00Z")
const HOST = new URL(FIXTURE_BLOG).host

const tag = (slug: string, displayName: string): PublicChannelTag => ({ type: "HASHTAG", slug, displayName })
const T = { vak: tag("vakansiya", "#вакансия"), it: tag("it", "#IT"), design: tag("dizayn", "#дизайн"), sovety: tag("sovety", "#советы") }

type Inline = string | ContentNode
const text = (t: string): ContentNode => ({ type: "Text", text: t })
const bold = (t: string): ContentNode => ({ type: "Bold", content: [text(t)] })
const link = (t: string, url: string): ContentNode => ({ type: "TextLink", url, content: [text(t)] })
const email = (t: string): ContentNode => ({ type: "Email", content: [text(t)] })
const mention = (t: string): ContentNode => ({ type: "Mention", content: [text(t)] })
const hashtag = (t: string): ContentNode => ({ type: "Hashtag", content: [text(t)] })
const p = (...parts: Inline[]): ContentNode => ({ type: "Paragraph", content: parts.map((x) => (typeof x === "string" ? text(x) : x)) })

function post(n: number, slug: string, createdAt: string, title: string, paragraphs: ContentNode[], extra: Partial<PostDetails> = {}): PostDetails {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    channelId: "00000000-0000-4000-8000-000000000000",
    slug: `${n}-${slug}`,
    createdAt,
    lastModifiedAt: createdAt,
    previewImage: null,
    title,
    description: title,
    content: { type: "Block", content: paragraphs },
    isShort: false,
    isFeatured: false,
    readTime: 1,
    moderation: [],
    action: null,
    tags: [],
    indexOverride: null,
    ...extra,
  }
}

export function fixturePosts(): PostDetails[] {
  return [
    post(
      201,
      "product-manager-nova",
      "2026-12-01T09:00:00Z",
      "Вакансия: Product Manager в Nova Pay",
      [
        p(bold("Вакансия: Product Manager в Nova Pay")),
        p("Nova Pay делает платёжное приложение для малого бизнеса, 400 тысяч пользователей."),
        p("Город: Москва, гибрид (2 дня в офисе)"),
        p("Занятость: полная"),
        p("Зарплата: 250 000 - 350 000 ₽ на руки"),
        p(bold("Чем предстоит заниматься:")),
        p("- вести мобильное приложение для продавцов\n- проводить интервью с клиентами и тестировать гипотезы\n- отвечать за конверсию в оплату"),
        p(bold("Требования:")),
        p("- опыт продакт-менеджером от 3 лет\n- SQL на уровне простых запросов\n- английский B2"),
        p(bold("Условия:")),
        p("- ДМС после испытательного срока\n- оплата конференций"),
        p("Отклик: ", email("jobs@novapay.example"), " с пометкой PM"),
        p(hashtag("#вакансия"), " ", hashtag("#IT")),
      ],
      { tags: [T.vak, T.it] },
    ),
    post(
      202,
      "dve-vakansii",
      "2026-11-28T15:00:00Z",
      "Две вакансии от знакомых",
      [
        p("Две вакансии от хороших знакомых, рубрика ", hashtag("#вакансия"), "."),
        p("___"),
        p(bold("Frontend-разработчик в Acme Cloud")),
        p("Удалённо, только из РФ. Стек: React, TypeScript."),
        p("Вилка: $3000-4000 в месяц"),
        p("Задачи: личный кабинет клиентов и дизайн-система"),
        p("Писать: ", mention("@acme_hr")),
        p("___"),
        p(bold("Дизайнер интерфейсов в Beta Studio")),
        p("Санкт-Петербург, работа в офисе на Петроградской."),
        p("Зарплата от 150 000 руб."),
        p("Портфолио и резюме - через ", link("форму отклика", "https://beta.example/jobs/designer")),
        p("___"),
        p("Кому нужно посмотреть резюме перед отправкой - пишите ", mention("@demo_jobs_channel"), ", разберу."),
      ],
      { tags: [T.vak, T.design] },
    ),
    post(
      203,
      "reklama-kursa",
      "2026-11-25T10:00:00Z",
      "Ищем менеджеров на курс",
      [p(bold("Ищем: менеджер по продажам")), p("Зарплата до 500 000 ₽! Пройди наш курс со скидкой 50% и получи работу мечты."), p("Требования: желание зарабатывать. Писать: ", mention("@kurs_sales"))],
      { moderation: [{ type: "ADS", metadata: { erid: "demo" } }], tags: [T.vak] },
    ),
    post(
      204,
      "oshibki-v-rezyume",
      "2026-11-22T08:00:00Z",
      "Пять ошибок в резюме",
      [
        p("Пять ошибок в резюме, из-за которых не зовут на собеседование."),
        p("Рекрутеры смотрят резюме полминуты, а вакансии собирают сотни откликов. Требования из вакансии стоит повторить в резюме своими словами."),
        p(hashtag("#советы")),
      ],
      { tags: [T.sovety] },
    ),
    post(
      205,
      "analitik-gamma",
      "2026-11-20T12:00:00Z",
      "Аналитик данных в Gamma",
      [p(bold("(Закрыто) Аналитик данных в Gamma Retail")), p("Москва, офис. Python, SQL, A/B-тесты."), p("Резюме: ", email("hr@gamma.example")), p(hashtag("#вакансия"))],
      { tags: [T.vak] },
    ),
    post(
      206,
      "qa-inzhener",
      "2026-09-01T10:00:00Z",
      "QA-инженер в Delta",
      [p(bold("QA-инженер в Delta Soft")), p("Удалённо. Ручное и автоматизированное тестирование, Playwright."), p("Зарплата: 120 - 160 тыс. руб."), p("Контакт: ", mention("@delta_hr")), p(hashtag("#вакансия"))],
      { tags: [T.vak] },
    ),
    post(207, "skrytyy", "2026-11-18T10:00:00Z", "Скрытый пост", [p(bold("Ищем курьера")), p("Оплата наличными, без договора. Писать: ", mention("@hidden_hr"))], { moderation: [{ type: "TERMS_VIOLATION", metadata: {} }] }),
  ]
}

const CHANNEL = {
  id: "00000000-0000-4000-8000-000000000000",
  name: "Демо-вакансии",
  description: "Вымышленный канал с вакансиями для тестов расширения jobs.",
  tgLink: `https://t.me/${FIXTURE_TG}`,
  tgChannelId: -1000000000003,
  tgChannelName: FIXTURE_TG,
  image: "/cdn/c.png",
  baseLink: FIXTURE_BLOG,
  subscribers: 42,
  inviteLink: null,
}

const item = (d: PostDetails): PostItem => ({ id: d.id, slug: d.slug, title: d.title, description: d.description, summary: d.title ?? "", previewImage: null, lastModifiedAt: d.lastModifiedAt!, action: null, tags: d.tags, indexOverride: null })

export function fixtureBlogFetch(opts: { calls?: string[] } = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
    opts.calls?.push(url.toString())
    if (url.host !== HOST) throw new Error(`offline mode: unexpected request to ${url.host}`)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    const posts = fixturePosts().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const page = (list: PostDetails[]) => {
      const size = Number(url.searchParams.get("size") ?? 50) || 50
      const n = Number(url.searchParams.get("page") ?? 0) || 0
      const more = (n + 1) * size < list.length
      return json({ posts: list.slice(n * size, (n + 1) * size).map(item), nextPage: more ? n + 1 : null, prevPage: n > 0 ? n - 1 : null, totalPosts: list.length })
    }
    // The channel photo: a 1x1 transparent PNG.
    if (url.pathname === "/cdn/c.png") return new Response(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"), { headers: { "content-type": "image/png" } })
    if (url.pathname === "/api/v1/channel") return json(CHANNEL)
    if (url.pathname === "/api/v1/tags") return json({ tags: Object.values(T) })
    if (url.pathname === "/api/v1/posts") return page(posts)
    const byTag = /^\/api\/v1\/posts\/by-tag\/([^/]+)$/.exec(url.pathname)
    if (byTag) return page(posts.filter((x) => x.tags.some((t) => t.slug === decodeURIComponent(byTag[1]!))))
    const one = /^\/api\/v1\/posts\/([^/]+)$/.exec(url.pathname)
    if (one) {
      const d = posts.find((x) => x.slug === decodeURIComponent(one[1]!))
      return d ? json(d) : json({ title: "Not Found", status: 404 }, 404)
    }
    return json({ title: "Not Found", status: 404 }, 404)
  }) as typeof fetch
}
