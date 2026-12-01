import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { INDEX_FILE } from "../../registry/scripts/paths.js"
import { SETUP_PROMPT_MAX_LINES, setupPrompt } from "../src/devprompt.js"
import { CORE_IDS, guideFor, isCoreExtension } from "../src/guides.js"
import { LANGS } from "../src/i18n.js"
import { type RegistryIndex, renderCard, renderDetail } from "../src/render.js"

/**
 * The core extensions (sitemap, llms-txt, ads-erid): always on for every blog, no switch. The site
 * shows the «Основа, всегда включено» pill on the card and the page, says it cannot be turned off,
 * and tells honestly what each one does (ads-erid hides the post, it does not just flag it).
 */

const registry = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as RegistryIndex
const byId = (id: string) => registry.extensions.find((e) => e.id === id)!

describe("core extensions", () => {
  it("are sitemap, llms-txt and ads-erid, as the backend default seomeow.extensions.core; builtin and stable", () => {
    expect([...CORE_IDS]).toEqual(["sitemap", "llms-txt", "ads-erid"])
    for (const id of CORE_IDS) {
      expect(byId(id).kind, id).toBe("builtin")
      expect(byId(id).status, id).toBe("stable")
    }
    expect(isCoreExtension("indexnow")).toBe(false)
    expect(isCoreExtension("my-sitemap")).toBe(false)
  })

  it("the card and the page show the «Основа» pill for core ids only", () => {
    for (const lang of LANGS) {
      const label = lang === "ru" ? "Основа, всегда включено" : "Core, always on"
      for (const id of CORE_IDS) {
        expect(renderCard(byId(id), lang), id).toContain(`<span class="pill pill-core">${label}</span>`)
        expect(renderDetail(registry, id, lang), id).toContain(`<span class="pill pill-core">${label}</span>`)
      }
      for (const id of ["indexnow", "rss", "embed", "insights"]) {
        expect(renderCard(byId(id), lang), id).not.toContain("pill-core")
        expect(renderDetail(registry, id, lang), id).not.toContain("pill-core")
      }
    }
  })

  it("«Как подключить» says always on and cannot be turned off; the developer block says 409", () => {
    for (const id of CORE_IDS) {
      const ru = renderDetail(registry, id, "ru")
      expect(ru, id).toContain("Основа, всегда включено: работает само для каждого блога, выключить нельзя")
      expect(ru, id).toContain("Выключить нельзя")
      expect(ru, id).toContain("409 extension-core-always-enabled")
      expect(ru, id).toContain("core: true")
      expect(ru, id).not.toContain("управление появится скоро")
      const en = renderDetail(registry, id, "en")
      expect(en, id).toContain("Core, always on: works on its own for every blog, cannot be turned off")
    }
  })

  it("«Проверь на своём канале» gives the blog's own files", () => {
    expect(guideFor(byId("sitemap")).channelLinks?.map((l) => l.path)).toEqual(["/sitemap.xml", "/sitemap-archive.xml", "/robots.txt"])
    expect(guideFor(byId("llms-txt")).channelLinks?.map((l) => l.path)).toEqual(["/llms.txt"])
    expect(guideFor(byId("ads-erid")).channelLinks).toBeUndefined()
    const page = renderDetail(registry, "sitemap", "ru")
    expect(page).toContain("https://alexandr-palchikov.seomeow.com/sitemap-archive.xml")
    expect(page).toContain("https://alexandr-palchikov.seomeow.com/robots.txt")
  })

  it("ads-erid tells what really happens: not published on the blog, 404, the dashboard columns, the known false positive", () => {
    const ext = byId("ads-erid")
    expect(ext.description.ru).toContain("не публикует такие посты в блоге")
    expect(ext.description.ru).not.toContain("помечает")
    expect(ext.description.en).toContain("does not publish those posts on the blog")
    const ru = renderDetail(registry, "ads-erid", "ru")
    expect(ru).toContain("страница отвечает 404")
    expect(ru).toContain("«Виден: Нет» и «Модерация: Реклама»")
    expect(ru).toContain("раздел «Посты и аналитика»")
    expect(ru).toContain("meridian")
    expect(ru).toContain("В Telegram пост остаётся")
    const svg = readFileSync(join(import.meta.dirname, "..", "assets", "media", "ads-erid.svg"), "utf8")
    expect(svg).toContain("В блоге не публикуется")
    expect(svg).not.toContain("channel.seomeow.com/post/")
  })

  it("sitemap and llms-txt describe the files the blog serves today", () => {
    const sitemap = renderDetail(registry, "sitemap", "ru")
    expect(sitemap).toContain("за последние 90 дней")
    expect(sitemap).toContain("sitemap-archive.xml")
    expect(byId("sitemap").description.ru).not.toContain("ручным noindex")
    const llms = renderDetail(registry, "llms-txt", "ru")
    expect(llms).toContain("до 200 последних постов")
    expect(llms).toContain("503")
    const svg = readFileSync(join(import.meta.dirname, "..", "assets", "media", "llms-txt.svg"), "utf8")
    expect(svg).toContain("## Подборки")
    expect(svg).toContain("/tags/ai")
  })

  it("the AI-chat prompt: core, no switch, how to check; within the line limit, no imperative to turn it off", () => {
    for (const lang of LANGS) {
      for (const id of CORE_IDS) {
        const prompt = setupPrompt(lang, "claude", byId(id), "Alexandr_Palchikov")
        expect(prompt.split("\n").length, `${id} ${lang}`).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
        expect(prompt, id).toContain("get_extension_setup")
        expect(prompt, id).toContain(lang === "ru" ? "«Основа, всегда включено»" : "“Core, always on”")
        expect(prompt, id).not.toMatch(/выключи |turn it off/)
      }
    }
    const sitemap = setupPrompt("ru", "claude", byId("sitemap"), "Alexandr_Palchikov")
    expect(sitemap).toContain("https://alexandr-palchikov.seomeow.com/sitemap-archive.xml")
    expect(sitemap).toContain("https://alexandr-palchikov.seomeow.com/robots.txt")
    expect(setupPrompt("ru", "claude", byId("llms-txt"), "")).toContain("https://<канал>.seomeow.com/llms.txt")
    expect(setupPrompt("ru", "codex", byId("ads-erid"), "Alexandr_Palchikov")).toContain(
      "кабинет (https://alexandr-palchikov.seomeow.com/dashboard), раздел «Посты и аналитика»",
    )
  })

  it("the «Основа» pill uses design tokens only", () => {
    const css = readFileSync(join(import.meta.dirname, "..", "styles.css"), "utf8")
    expect(css).toMatch(/\.pill-core \{ background: var\(--color-accent-soft\); color: var\(--color-link\); \}/)
  })
})
