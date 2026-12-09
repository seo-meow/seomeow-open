// @vitest-environment happy-dom
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ExtensionManifest } from "@seomeow/sdk"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { buildIndex, loadRegistry } from "../../registry/src/index.js"
import { EXTENSIONS_DIR, INDEX_FILE } from "../../registry/scripts/paths.js"
import { buildSite } from "../scripts/build.js"
import { isInstalled, isLive, sortExtensions } from "../src/catalog.js"
import { DEFAULT_SITE_URL, loginUrl, MAX_BOT_URL, siteLoginUrl, siteUrl } from "../src/config.js"
import { AGENT_TOOLS, customizeId, devPrompt, MAX_PROMPT_LINES, MCP_COMMANDS } from "../src/devprompt.js"
import { guideFor } from "../src/guides.js"
import { LANGS } from "../src/i18n.js"
import {
  EMPTY_FILTERS,
  esc,
  filterExtensions,
  type RegistryIndex,
  renderBuild,
  renderCard,
  renderChannelLinks,
  renderDetail,
  renderHome,
  renderSettingsPreview,
} from "../src/render.js"

const registry = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as RegistryIndex
const SITE = join(import.meta.dirname, "..")

const community: ExtensionManifest = {
  id: "post-digest",
  name: "Дайджест постов",
  description: { ru: "Еженедельная подборка постов на почту.", en: "A weekly email digest of posts." },
  author: { name: "Dev", url: "https://example.com" },
  kind: "service",
  categories: ["analytics"],
  scopes: ["posts:read"],
  endpoints: { setup_url: "https://example.com/setup" },
  license: "MIT",
  status: "beta",
  pricing: "free",
}

/** Distinct extensions shown (featured and recent shelves repeat cards from the full list). */
function cardCount(html: string): number {
  return new Set([...html.matchAll(/data-ext-id="([^"]+)"/g)].map((m) => m[1])).size
}

describe("registry → site", () => {
  it("index.json matches the YAML manifests (run npm run registry:build after editing a manifest)", () => {
    const { extensions, errors } = loadRegistry(EXTENSIONS_DIR)
    expect(errors).toEqual([])
    expect(buildIndex(extensions)).toEqual(registry)
  })

  for (const lang of LANGS) {
    it(`renders a card and a detail page for every extension (${lang})`, () => {
      const home = renderHome(registry, lang)
      expect(cardCount(home)).toBe(registry.count)
      for (const ext of registry.extensions) {
        const card = renderCard(ext, lang)
        expect(card).toContain(`href="#/ext/${ext.id}"`)
        expect(card).toContain(esc(ext.description[lang].slice(0, 20)))
        const detail = renderDetail(registry, ext.id, lang)
        expect(detail).toContain(`data-detail-id="${ext.id}"`)
        expect(detail).toContain(`registry/extensions/${ext.id}/extension.yaml`)
        expect(guideFor(ext).steps.length).toBeGreaterThan(0)
      }
    })
  }

  it("picks up a new registry entry with no site changes (community badge, generic steps)", () => {
    const next: RegistryIndex = { ...registry, count: registry.count + 1, extensions: [...registry.extensions, community] }
    const home = renderHome(next, "ru")
    expect(cardCount(home)).toBe(registry.count + 1)
    expect(home).toContain(">Посмотреть<")
    expect(home).toContain('class="ext-icon ext-icon-sm monogram"')
    expect(home).toContain("preview-empty")
    expect(home).toContain('data-category="analytics"')
    const detail = renderDetail(next, "post-digest", "ru")
    expect(detail).toContain("https://example.com/setup")
    expect(detail).toContain("Бесплатно")
  })

  it("filters by text, category and status", () => {
    const all = registry.extensions
    expect(filterExtensions(all, EMPTY_FILTERS)).toHaveLength(all.length)
    expect(filterExtensions(all, { ...EMPTY_FILTERS, query: "max" }).map((e) => e.id)).toContain("max-export")
    expect(filterExtensions(all, { ...EMPTY_FILTERS, query: "перевод" }).map((e) => e.id)).toContain("translate")
    expect(filterExtensions(all, { ...EMPTY_FILTERS, category: "crossposting" }).every((e) => e.categories.includes("crossposting"))).toBe(true)
    expect(filterExtensions(all, { ...EMPTY_FILTERS, status: "planned" }).every((e) => e.status === "planned")).toBe(true)
    expect(filterExtensions(all, { ...EMPTY_FILTERS, query: "zzzz-nothing" })).toHaveLength(0)
    expect(renderHome(registry, "ru", { ...EMPTY_FILTERS, query: "zzzz-nothing" })).toContain("data-reset")
  })

  it("escapes manifest text", () => {
    const evil = { ...community, id: "evil", name: '<img src=x onerror="alert(1)">' }
    const html = renderCard(evil, "ru") + renderDetail({ ...registry, extensions: [evil] }, "evil", "ru")
    expect(html).not.toContain("<img src=x")
    expect(html).toContain("&lt;img")
  })

  it("embed page: plain steps, honest developer block, team authors, feedback with a Telegram nickname", () => {
    const ru = renderDetail(registry, "embed", "ru")
    // How to connect: the dashboard switch, the settings, Tilda T123, WordPress Custom HTML, any builder.
    expect(ru).toContain("раздел «Расширения», и включи «Канал на вашем сайте»")
    expect(ru).toContain("Tilda: добавь блок T123 «HTML-код»")
    expect(ru).toContain("WordPress: блок «Произвольный HTML»")
    expect(ru).toContain("Другой конструктор: блок «HTML», «Код» или «Embed»")
    expect(ru).toContain("«Лента отключена автором»")
    expect(ru).not.toMatch(/\b(endpoint|DOM|API-ключ|шорткод)\b/i)
    // Snippet with the noscript fallback.
    expect(ru).toContain("&lt;noscript&gt;")
    // Developer block: public read scopes only, no events, data source spelled out.
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>posts:read</code>")
    expect(dev).toContain("<code>channel:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("/api/v1/extensions")
    // Authors: SeoMeow, contributor AleksandrPalchikov.
    expect(ru).toContain("github.com/AleksandrPalchikov")
    // Feedback form for this extension with a required Telegram nickname.
    expect(ru).toMatch(/data-feedback-form data-ext="embed"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    const en = renderDetail(registry, "embed", "en")
    expect(en).toContain("Tilda: add block T123")
    expect(en).toContain("Custom HTML")
  })

  it("rss page: plain steps, readers and bots, honest developer block, team authors, feedback", () => {
    const ru = renderDetail(registry, "rss", "ru")
    expect(ru).toContain("RSS - это лента новых постов блога")
    expect(ru).toContain("раздел «Расширения», и включи «RSS»")
    expect(ru).toContain("«Скопировать адрес»")
    expect(ru).toContain("Feedly, Inoreader")
    expect(ru).toContain("любой бот для RSS")
    expect(ru).toContain("Mailchimp")
    expect(ru).toContain("Zapier или Make")
    expect(ru).not.toMatch(/Дзен|Dzen/i)
    expect(ru).not.toMatch(/\b(endpoint|DOM|API-ключ)\b/i)
    expect(ru).toContain("https://alexandr-palchikov.seomeow.com/feed.json")
    expect(ru).not.toContain("seomeow.com/json")
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>posts:read</code>")
    expect(dev).toContain("<code>channel:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("/api/v1/extensions")
    expect(dev).toContain("отвечают 404")
    expect(dev).toContain("JSON Feed 1.1")
    // Authors: P40b0s wrote most of seo-meow/rss (outside developer, registry/contributors.json).
    expect(ru).toContain("github.com/alesharik")
    expect(ru).toContain("github.com/P40b0s")
    expect(ru).toContain('src="https://github.com/P40b0s.png?size=80"')
    expect(ru).toMatch(/data-feedback-form data-ext="rss"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    const en = renderDetail(registry, "rss", "en")
    expect(en).toContain("RSS campaigns in Mailchimp")
    expect(en).toContain("answer 404")
  })

  it("indexnow page: on by default, how to turn it off, what off means, honest developer block, team authors, feedback", () => {
    const ru = renderDetail(registry, "indexnow", "ru")
    // Turning it off is beta (backend#37, indexnow#22 in review, flags off): the page says so
    // everywhere it mentions the switch, and never says it can be turned off today.
    expect(ru).toContain("Работает само для каждого блога; выключение в кабинете - скоро")
    expect(ru).not.toContain("выключается в кабинете")
    expect(ru).toContain("Бета: переключатель заработает после запуска расширений в кабинете, а пока IndexNow работает для всех блогов.")
    expect(ru).toContain("выключение по каналу на ревью, пока работает у всех.")
    expect(ru).toContain("в Яндекс, Bing и другие поисковики по протоколу IndexNow")
    expect(ru).toContain("раздел «Расширения», и выключи «IndexNow»")
    expect(ru).toContain("задним числом не отправляются")
    expect(ru).toContain("уже отправленные остаются у поисковиков")
    expect(ru).toContain("https://alexandr-palchikov.seomeow.com/sitemap.xml")
    expect(ru).not.toMatch(/гарантир|за минуту|в топ/i)
    expect(ru).not.toContain("Включено для всех блогов.")
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>posts:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("событие post.changed из внутренней очереди")
    expect(dev).toContain("Публичный API не используется")
    expect(dev).toContain("Бета, на ревью и за флагами: после запуска сервис будет раз в минуту читать")
    expect(dev).toContain("пропускать их посты без запроса к поисковикам")
    expect(dev).toContain("Сейчас выключить нельзя, посты всех каналов отправляются.")
    expect(dev).not.toMatch(/Сервис раз в минуту читает/)
    expect(dev).toContain("Сколько и когда проиндексировать, решает поисковик")
    expect(ru).toContain("github.com/alesharik")
    expect(ru).toContain("github.com/AleksandrPalchikov")
    // ArmoredGull: two commits in seo-meow/indexnow, April 2025 (registry/contributors.json).
    expect(ru).toContain("github.com/ArmoredGull")
    expect(ru).toContain('src="https://github.com/ArmoredGull.png?size=80"')
    expect(ru).toMatch(/data-feedback-form data-ext="indexnow"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    const en = renderDetail(registry, "indexnow", "en")
    expect(en).toContain("turn “IndexNow” off")
    expect(en).toContain("turning it off in the dashboard is coming soon")
    expect(en).toContain("Beta: the switch starts working once extensions launch in the dashboard")
    expect(en).not.toContain("can be turned off in the dashboard")
    expect(en).toContain("are not sent afterwards")
  })

  it("youtube-transcript page: on by default, beta switch, off hides not deletes, honest search note, team authors, feedback", () => {
    const ru = renderDetail(registry, "youtube-transcript", "ru")
    expect(ru).toContain("Работает само для каждого блога; выключение в кабинете - скоро")
    expect(ru).toContain("блок «Полный транскрипт видео»")
    expect(ru).toContain("Расшифровки пропадут из блога, но не удалятся: включишь обратно - вернутся.")
    expect(ru).toContain("Бета: переключатель заработает после запуска расширений в кабинете, а пока расшифровка работает для всех блогов.")
    expect(ru).toContain("если у видео их нет, расшифровки не будет")
    expect(ru).toContain("короткие youtu.be и m.youtube.com - нет")
    expect(ru).toContain("выключение по каналу на ревью, пока работает у всех.")
    // No claim that search engines read the transcript today: the blog shows it only after a click.
    expect(ru).not.toContain("содержание видео находят поисковики")
    expect(ru).not.toMatch(/гарантир|в топ|за минуту/i)
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>posts:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("GET /api/v1/posts/{slug}/resources")
    expect(dev).toContain("Сейчас выключить нельзя.")
    expect(dev).toContain("поисковики его не видят")
    expect(ru).toContain("github.com/alesharik")
    expect(ru).toContain("github.com/AleksandrPalchikov")
    expect(ru).toMatch(/data-feedback-form data-ext="youtube-transcript"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    const en = renderDetail(registry, "youtube-transcript", "en")
    expect(en).toContain("turning it off in the dashboard is coming soon")
    expect(en).toContain("are not deleted: turn it back on and they return")
    expect(en).toContain("search engines do not see it")
  })

  it("price pill: the manifest's pricing, never a bare «Платно» while the price is not decided", () => {
    const get = (id: string) => registry.extensions.find((e) => e.id === id)!
    // The manifests keep their value: the site only adds that the price is not final.
    expect(get("youtube-transcript").pricing).toBe("paid")
    expect(get("translate").pricing).toBe("paid")
    for (const id of ["youtube-transcript", "translate"]) {
      expect(renderCard(get(id), "ru"), id).toContain('<span class="pill pill-paid">Платно, цена уточняется</span>')
      expect(renderDetail(registry, id, "ru"), id).toContain('<span class="pill pill-paid">Платно, цена уточняется</span>')
      expect(renderDetail(registry, id, "en"), id).toContain('<span class="pill pill-paid">Paid, price to be confirmed</span>')
      expect(renderDetail(registry, id, "ru"), id).not.toContain('<span class="pill pill-paid">Платно</span>')
    }
    for (const id of ["book", "avatar", "audio2text", "custom-domain"]) {
      expect(get(id).pricing, id).toBeUndefined()
      expect(renderCard(get(id), "ru"), id).toContain('<span class="pill pill-paid">Цена уточняется</span>')
      expect(renderDetail(registry, id, "ru"), id).toContain('<span class="pill pill-paid">Цена уточняется</span>')
    }
    // No pricing and nothing pending: no pill at all.
    expect(renderCard(get("rss"), "ru")).not.toContain("pill-paid")
  })

  it("ai-alt page: beta, paused task said plainly, off hides not deletes, plain fallback alt, team authors, feedback", () => {
    const ru = renderDetail(registry, "ai-alt", "ru")
    expect(ru).toContain("Новые описания сейчас не создаются (пауза с января 2026): блог показывает только сделанные раньше.")
    // Not «works on its own»: no new descriptions are made, so the page must not say it works by itself.
    expect(ru).not.toContain("Работает само для каждого блога")
    expect(ru).not.toContain("Включено на твоём блоге по умолчанию.")
    expect(ru).toContain("Бета: создание новых описаний сейчас на паузе.")
    expect(ru).toContain("общая подпись «Фотография поста»")
    expect(ru).toContain("Описания пропадут из блога, но не удалятся: включишь обратно - вернутся.")
    expect(ru).toContain("MCP get_post показывает описания картинок поста")
    // The old promise that AI writes descriptions of new photos is gone: the task is paused.
    expect(ru).not.toContain("ИИ сам напишет")
    expect(ru).not.toMatch(/гарантир|в топ|за минуту/i)
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>posts:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("GET /api/v1/posts/{slug}/resources")
    expect(dev).toContain("Сейчас выключить нельзя.")
    expect(dev).toContain("сейчас не запускается")
    expect(ru).toContain("github.com/alesharik")
    expect(ru).toContain("github.com/AleksandrPalchikov")
    expect(ru).not.toContain("github.com/AlexanderAbramovPav")
    expect(ru).toMatch(/data-feedback-form data-ext="ai-alt"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    expect(ru).toContain('href="docs/extension-ai-alt.html"')
    const en = renderDetail(registry, "ai-alt", "en")
    expect(en).toContain("New descriptions are not being made now")
    expect(en).toContain("are not deleted: turn it back on and they return")
  })

  it("insights page: beta, the report comes on its own, frequency and next date in the dashboard, /digest off wins, team authors, feedback", () => {
    const ru = renderDetail(registry, "insights", "ru")
    expect(ru).toContain("Бета: отчёт пока не рассылается, подсказки выключены.")
    expect(ru).toContain("Отчёт пока не рассылается: рассылка, подсказки и переключатель в кабинете заработают после запуска расширений (бета).")
    expect(ru).toContain("Там видна дата следующего отчёта")
    expect(ru).toContain("Команда в боте главнее кабинета")
    expect(ru).toContain("Выключение расширения ничего не удаляет")
    expect(ru).toContain("Читателям блога расширение ничего не показывает.")
    expect(ru).not.toMatch(/гарантир|в топ|за минуту/i)
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>stats:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("GET /front-api/insights-digest")
    expect(dev).toContain("FNV-1a")
    expect(dev).toContain("Кнопки «Удалить данные» у расширения нет")
    expect(ru).toContain("github.com/AleksandrPalchikov")
    expect(ru).not.toContain("github.com/AlexanderAbramovPav")
    expect(ru).not.toContain("github.com/alesharik")
    expect(ru).toMatch(/data-feedback-form data-ext="insights"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    expect(ru).toContain('href="docs/extension-insights.html"')
    const en = renderDetail(registry, "insights", "en")
    expect(en).toContain("The bot command wins over the dashboard")
    expect(en).toContain("Turning the extension off deletes nothing")
  })

  it("max-export page: beta, started from the dashboard, the button 'скоро', one-time, off deletes nothing in MAX, team authors, feedback", () => {
    const ru = renderDetail(registry, "max-export", "ru")
    expect(ru).toContain("Разовый перенос через бота SeoMeow в MAX, запуск из кабинета. Бета: ссылка на бота - скоро")
    expect(ru).toContain("карточку «Экспорт в MAX» и включи расширение")
    expect(ru).toContain("Бот сразу узнает твой Telegram-канал")
    expect(ru).toContain("Ссылка из кабинета работает сутки")
    expect(ru).toContain("«Обновить список»")
    expect(ru).toContain("новые посты в MAX сами не попадают")
    expect(ru).toContain("Опросы, стикеры и кубики не переносятся")
    expect(ru).toContain("перенесённые посты остаются в твоём канале MAX")
    expect(ru).not.toMatch(/гарантир|в топ|за минуту|max\.seomeow\.com/i)
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>channel:read</code>")
    expect(dev).not.toContain("<code>posts:read</code>")
    expect(dev).not.toContain("<code>webhooks</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("GET /api/v1/extensions")
    expect(dev).toContain("Перенос, который уже идёт, доходит до конца")
    expect(dev).toContain("require_owner_link")
    expect(ru).toContain("github.com/alesharik")
    expect(ru).toContain("github.com/AleksandrPalchikov")
    expect(ru).not.toContain("github.com/AlexanderAbramovPav")
    expect(ru).toMatch(/data-feedback-form data-ext="max-export"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    expect(ru).toContain('href="docs/extension-max-export.html"')
    const en = renderDetail(registry, "max-export", "en")
    expect(en).toContain("The dashboard link works for a day")
    expect(en).toContain("Turning the extension off deletes nothing")
  })

  it("is-ai-ready page: beta, the audit works today by link, steps from the card, what is checked, off changes nothing on the blog, team authors, feedback", () => {
    const ru = renderDetail(registry, "is-ai-ready", "ru")
    const en = renderDetail(registry, "is-ai-ready", "en")
    expect(ru).toContain("Проверка работает уже сейчас по ссылке; кнопка с адресом блога в кабинете - бета, скоро")
    expect(ru).toContain("карточку «Is AI Ready» и включи расширение")
    expect(ru).toContain("Нажми «Проверить блог»")
    expect(ru).toContain("вставь адрес блога из карточки")
    expect(ru).toContain("robots.txt, sitemap.xml и llms.txt")
    expect(ru).toContain("а не место в поиске или в ответах ИИ")
    expect(ru).toContain("на блоге ничего не меняется")
    expect(ru).toContain('href="https://seomeow.com/is-ai-ready"')
    expect(ru).not.toMatch(/гарантир|в топ|в работе/i)
    // The picture shows only what the audit checks (no load speed).
    const media = readFileSync(join(INDEX_FILE, "..", "..", "site", "assets", "media", "is-ai-ready.svg"), "utf8")
    expect(media).toContain("Sitemap в robots.txt")
    expect(media).not.toContain("Быстрая загрузка")
    const dev = ru.slice(ru.indexOf('<details class="panel dev">'))
    expect(dev).toContain("<code>channel:read</code>")
    expect(dev).not.toContain("<code>posts:read</code>")
    expect(dev).toMatch(/<dt>События<\/dt><dd><span class="muted">нет<\/span><\/dd>/)
    expect(dev).toContain("API SeoMeow оно не вызывает")
    expect(dev).toContain("ссылка не тратит лимиты")
    // The audit page is branded GolOps for now: no text calls it a SeoMeow tool or app.
    const manifest = registry.extensions.find((e) => e.id === "is-ai-ready")!
    expect(manifest.description.ru).toContain("страница пока в оформлении GolOps")
    expect(manifest.description.en).toContain("still branded GolOps")
    expect(ru).not.toMatch(/инструмент[а-я]* SeoMeow|приложени[а-я]* SeoMeow/)
    expect(en).not.toMatch(/SeoMeow tool|SeoMeow app/)
    expect(ru).toContain("рекламные фразы GolOps про поисковую выдачу: к оценке они не относятся")
    // Who gets the address: the third parties are named, not only the audit's own database.
    expect(dev).toContain("Firecrawl")
    expect(dev).toContain("Baseten")
    expect(dev).toContain("Google Analytics и Яндекс Метрика с Вебвизором")
    expect(dev).toContain("событие «Анализировать» с адресом")
    // The limit: per IP, and that key is shared per edge node (not "per address").
    expect(dev).not.toContain("с одного адреса")
    expect(dev).toContain("ключ общий на узел edge")
    expect(ru).toContain("github.com/AlexanderAbramovPav")
    expect(ru).toContain("github.com/alesharik")
    expect(ru).toContain("github.com/AleksandrPalchikov")
    expect(ru).toMatch(/data-feedback-form data-ext="is-ai-ready"/)
    expect(ru).toMatch(/<input id="fb-telegram" name="telegram" required/)
    expect(ru).toContain('href="docs/extension-is-ai-ready.html"')
    expect(en).toContain("The audit works today by link")
    expect(en).toContain("changes nothing on the blog")
  })

  it("shows embed preview + snippet, MAX bot link, feed URLs and the translate settings form", () => {
    const embed = renderDetail(registry, "embed", "ru")
    expect(embed).toContain("<seomeow-feed")
    expect(embed).toContain("data-channel=&quot;Alexandr_Palchikov&quot;")
    const max = renderDetail(registry, "max-export", "ru")
    if (MAX_BOT_URL) {
      expect(max).toContain(`href="${MAX_BOT_URL}"`)
    } else {
      // Link to the bot is not known yet: the button is there, disabled, with "скоро".
      expect(max).toMatch(/<button type="button" class="btn btn-primary" disabled data-action-soon>Открыть бота в MAX <span class="btn-soon">скоро<\/span><\/button>/)
      expect(max).not.toContain("max.seomeow.com")
      expect(renderDetail(registry, "max-export", "en")).toContain('<span class="btn-soon">soon</span>')
    }
    expect(renderDetail(registry, "rss", "ru")).toContain("https://alexandr-palchikov.seomeow.com/rss")
    expect(renderChannelLinks("t.me/Some_Channel", ["/sitemap.xml"], ["Sitemap"])).toContain("https://some-channel.seomeow.com/sitemap.xml")
    expect(renderChannelLinks("", ["/rss"], ["RSS"])).toBe("")

    const translate = registry.extensions.find((e) => e.id === "translate")
    expect(translate).toBeDefined()
    const form = renderSettingsPreview(translate!, "ru")
    for (const code of ["en", "de", "es", "fr", "it", "pt", "tr", "ar", "zh", "hi", "kk", "uz"]) expect(form).toContain(`title="${code}"`)
    expect(form).toContain("Адаптировать")
    expect(form).toContain("Точный перевод")
    expect(form).toContain("Не переводить")
    expect(form).toMatch(/name="setting-mode" disabled checked/)
    expect(renderSettingsPreview(translate!, "en")).toContain("Translation mode")
    const page = renderDetail(registry, "translate", "ru")
    expect(page).toContain("Выбери 1-2 языка")
    expect(page).toContain("status-beta")
  })

  it("renders the build-your-own page with the MCP command", () => {
    expect(renderBuild("ru")).toContain("claude mcp add seomeow -- npx -y @seomeow/mcp")
    expect(renderBuild("en")).toContain("Open a pull request")
  })
})

describe("icons, previews, catalog shelves, developer prompt", () => {
  it("every builtin has an icon and a preview in the shared system, and the files exist", () => {
    for (const ext of registry.extensions.filter((e) => e.kind === "builtin")) {
      expect(ext.icon, ext.id).toBe(`site/assets/icons/${ext.id}.svg`)
      expect(ext.media?.[0], ext.id).toBe(`site/assets/media/${ext.id}.svg`)
      const svg = readFileSync(join(SITE, ext.icon!.slice(5)), "utf8")
      expect(svg).toContain('viewBox="0 0 24 24"')
      expect(svg).toContain('stroke-width="1.75"')
      expect(svg).toContain('stroke="currentColor"')
      expect(existsSync(join(SITE, ext.media![0]!.slice(5)))).toBe(true)
      expect(renderCard(ext, "ru")).toContain("ext-glyph")
    }
  })

  it("default order: live first, then by rank; newest-first follows meta dates; installed filter", () => {
    const order = sortExtensions(registry.extensions, "ru")
    const firstOther = order.findIndex((e) => !isLive(e))
    expect(order.slice(firstOther).some(isLive)).toBe(false)
    const meta = { added: Object.fromEntries(registry.extensions.map((e) => [e.id, e.id === "book" ? "2027-01-01" : "2026-11-30"])) }
    expect(sortExtensions(registry.extensions, "ru", "new", meta)[0]!.id).toBe("book")
    const on = filterExtensions(registry.extensions, { installed: "on" })
    expect(on.length).toBeGreaterThan(0)
    expect(on.every(isInstalled)).toBe(true)
    expect(filterExtensions(registry.extensions, { installed: "off" }).length).toBe(registry.count - on.length)
    expect(filterExtensions(registry.extensions, { category: "embed" }).map((e) => e.id)).toEqual(expect.arrayContaining(["embed", "site-sync"]))
    expect(filterExtensions(registry.extensions, { category: "translate" }).map((e) => e.id)).toEqual(["translate"])
  })

  it("the developer prompt stays at most 12 lines for every agent, mode and extension", () => {
    for (const lang of LANGS)
      for (const tool of AGENT_TOOLS) {
        const fresh = devPrompt(lang, tool, "new", "my-ext")
        expect(fresh.split("\n").length).toBeLessThanOrEqual(MAX_PROMPT_LINES)
        expect(fresh).toContain(MCP_COMMANDS[tool])
        for (const ext of registry.extensions) {
          const p = devPrompt(lang, tool, "customize", customizeId(ext), ext)
          expect(p.split("\n").length, `${ext.id}/${tool}`).toBeLessThanOrEqual(MAX_PROMPT_LINES)
          expect(p).toContain(`registry/extensions/${customizeId(ext)}/extension.yaml`)
        }
      }
  })

  it("renders settings previews for every manifest with settings", () => {
    for (const ext of registry.extensions.filter((e) => e.settings)) {
      const form = renderSettingsPreview(ext, "ru")
      expect(form, ext.id).toContain("settings-form")
    }
    const siteSync = registry.extensions.find((e) => e.id === "site-sync")!
    expect(renderSettingsPreview(siteSync, "ru")).toContain("Сайт владельца основной")
    expect(renderSettingsPreview(siteSync, "ru")).toContain('placeholder="https://example.com/blog/{slug}"')
    const book = registry.extensions.find((e) => e.id === "book")!
    expect(renderSettingsPreview(book, "en")).toContain("Print-ready PDF")
    expect(renderSettingsPreview(book, "ru")).toContain("settings-nested")
  })
})

describe("app in a DOM", () => {
  beforeAll(() => {
    ;(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__ = true
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    location.hash = ""
  })

  it("routes home → every detail page → build, filters and switches language without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline in tests"))))
    const { mount } = await import("../src/app.js")
    document.body.innerHTML = `<button data-lang-toggle></button><main id="app"></main>`
    const root = document.getElementById("app")!
    const app = mount(root, registry, "ru")

    location.hash = "#/"
    app.render()
    const ids = () => new Set([...root.querySelectorAll("[data-ext-id]")].map((n) => n.getAttribute("data-ext-id")))
    expect(ids().size).toBe(registry.count)

    const search = root.querySelector<HTMLInputElement>("#q")!
    search.value = "MAX"
    search.dispatchEvent(new Event("input", { bubbles: true }))
    expect([...ids()]).toContain("max-export")
    expect(ids().size).toBeLessThan(registry.count)

    root.querySelector<HTMLButtonElement>('[data-category="seo"]')!.click()
    expect(app.filters.category).toBe("seo")

    for (const ext of registry.extensions) {
      location.hash = `#/ext/${ext.id}`
      app.render()
      expect(root.querySelector(`[data-detail-id="${ext.id}"]`)).not.toBeNull()
    }

    location.hash = "#/ext/embed"
    app.render()
    const form = root.querySelector<HTMLFormElement>("[data-embed-form]")!
    form.querySelector<HTMLInputElement>("input[name=channel]")!.value = "durov"
    form.dispatchEvent(new Event("submit", { cancelable: true }))
    expect(root.querySelector("#embed-snippet")!.textContent).toContain('data-channel="durov"')
    expect(root.querySelector("seomeow-feed")!.getAttribute("channel")).toBe("durov")

    location.hash = "#/ext/translate"
    app.render()
    const dialog = document.createElement("dialog")
    dialog.id = "dev-modal"
    dialog.innerHTML = '<div data-dev-modal-body></div>'
    document.body.append(dialog)
    const app2 = mount(document.createElement("main"), registry, "ru")
    app2.openModal("customize", "translate")
    expect(dialog.querySelector("[data-dev-prompt]")!.textContent).toContain("my-translate")
    ;(dialog.querySelector('[data-dev-tool="codex"]') as HTMLButtonElement).click()
    expect(dialog.querySelector("[data-dev-prompt]")!.textContent).toContain("codex mcp add seomeow")

    location.hash = "#/build"
    app.render()
    expect(root.textContent).toContain("Своё расширение за 5 минут")
    expect(root.querySelector("[data-dev-prompt]")!.textContent).toContain("scaffold_extension")

    app.setLang("en")
    expect(document.documentElement.lang).toBe("en")
    expect(root.textContent).toContain("Your own extension in 5 minutes")

    location.hash = "#/ext/does-not-exist"
    app.render()
    expect(root.textContent).toContain("No such extension")
  })
})

// Every build makes the demos too (about 1 100 vacancy pages of the jobs archive): 20-30 s on a busy machine.
describe("site build", () => {
  it("copies the current registry/index.json next to app.js", async () => {
    const out = mkdtempSync(join(tmpdir(), "seomeow-site-"))
    await buildSite(out, { quiet: true })
    expect(JSON.parse(readFileSync(join(out, "registry.json"), "utf8"))).toEqual(registry)
    expect(existsSync(join(out, "app.js"))).toBe(true)
    const html = readFileSync(join(out, "index.html"), "utf8")
    expect(html).toMatch(/src="app\.js\?v=[0-9a-f]{8}"/)
    expect(html).not.toContain("data-bust")
    const meta = JSON.parse(readFileSync(join(out, "meta.json"), "utf8")) as { added: Record<string, string> }
    expect(Object.keys(meta.added).sort()).toEqual(registry.extensions.map((e) => e.id).sort())
    for (const ext of registry.extensions) {
      if (ext.icon?.startsWith("site/")) expect(existsSync(join(out, ext.icon.slice(5)))).toBe(true)
    }
  }, 60_000)

  it("puts the configured public address into the canonical link and llms.txt", async () => {
    const out = mkdtempSync(join(tmpdir(), "seomeow-site-url-"))
    await buildSite(out, { quiet: true, url: "https://catalog.example.org/" })
    const html = readFileSync(join(out, "index.html"), "utf8")
    expect(html).toContain('<link rel="canonical" href="https://catalog.example.org/">')
    expect(html).toContain('<meta property="og:url" content="https://catalog.example.org/">')
    const llms = readFileSync(join(out, "llms.txt"), "utf8")
    expect(llms).toContain("https://catalog.example.org/registry.json")
    expect(llms).toContain("https://catalog.example.org/docs/agents.html")
    expect(llms).not.toContain(DEFAULT_SITE_URL)
    // «Войти» returns to the configured address, on the catalog and on every doc page.
    const login = loginUrl("https://catalog.example.org/").replaceAll("&", "&amp;")
    expect(html).toContain(`href="${login}"`)
    expect(readFileSync(join(out, "docs", "index.html"), "utf8")).toContain(`href="${login}"`)
  }, 60_000)

  it("SITE_LOGIN_URL replaces the login link", async () => {
    const out = mkdtempSync(join(tmpdir(), "seomeow-site-login-"))
    await buildSite(out, { quiet: true, login: "https://login.example.org/start" })
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain('href="https://login.example.org/start" data-login')
    expect(() => siteLoginUrl("javascript:alert(1)", DEFAULT_SITE_URL)).toThrow()
  }, 60_000)
})

describe("public address config", () => {
  it("falls back to the default and rejects anything but http(s)", () => {
    expect(siteUrl(undefined)).toBe(DEFAULT_SITE_URL)
    expect(siteUrl("  ")).toBe(DEFAULT_SITE_URL)
    expect(siteUrl("https://x.example/")).toBe("https://x.example")
    expect(() => siteUrl("javascript:alert(1)")).toThrow()
    expect(() => siteUrl("not a url")).toThrow()
  }, 60_000)

  it("docs spell out the same default address as site/src/config.ts", () => {
    // Change DEFAULT_SITE_URL and this test lists the files to update.
    for (const file of ["README.md", "README.en.md", "docs/embed.md", "site/llms.txt"]) {
      expect(readFileSync(join(SITE, "..", file), "utf8"), file).toContain(DEFAULT_SITE_URL)
    }
  })
})

describe("route parsing never throws", () => {
  it("treats a broken escape as an unknown extension", async () => {
    const { parseRoute } = await import("../src/app.js")
    expect(parseRoute("#/ext/%")).toEqual({ page: "ext", id: "%" })
    expect(parseRoute("#/ext/%E0%A4%A?open=setup")).toEqual({ page: "ext", id: "%E0%A4%A", open: "setup" })
    expect(parseRoute("#/?search")).toEqual({ page: "home", category: "", search: true })
    expect(parseRoute("#/")).toEqual({ page: "home", category: "" })
    expect(parseRoute("#/ext/rss")).toEqual({ page: "ext", id: "rss" })
  })
})
