// @vitest-environment happy-dom
/**
 * "Connect in 3 steps" on the extension page: one main button in the header, the block right under
 * the preview (channel, prompt to copy or open in a chat, dashboard), the sample chat built from the
 * extension's own guide, and a prompt an author can paste into an ordinary AI chat without MCP.
 */
import { readFileSync } from "node:fs"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { INDEX_FILE } from "../../registry/scripts/paths.js"
import { LOGIN_URL } from "../src/config.js"
import { chatLink, PREFILL_URL_MAX, SETUP_PROMPT_MAX_LINES, settingsLines, setupPrompt } from "../src/devprompt.js"
import { CORE_IDS, displayName, guideFor } from "../src/guides.js"
import { LANGS } from "../src/i18n.js"
import { chatDemo, clip, connectData, type RegistryIndex, renderConnect, renderDetail } from "../src/render.js"

const registry = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as RegistryIndex
const byId = (id: string) => registry.extensions.find((e) => e.id === id)!

describe("the connect prompt reads like the author wrote it and carries everything itself", () => {
  it("starts with who is asking and why, never with a command; ends with what the last message must say", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        for (const channel of ["", "Alexandr_Palchikov"]) {
          const p = setupPrompt(lang, "claude", ext, channel)
          const first = p.split("\n")[0]!
          expect(first, ext.id).toMatch(lang === "ru" ? /^Я веду Telegram-канал/ : /^I run (a|the) Telegram channel/)
          expect(first, ext.id).not.toMatch(/npx|mcp|MCP|get_extension_setup|Подключи|Вызови|Connect the|Call /)
          expect(first, ext.id).toContain(displayName(ext, lang))
          expect(first, ext.id).toContain(lang === "ru" ? "по одному за раз" : "one step at a time")
          expect(p, ext.id).toContain(lang === "ru" ? "В конце скажи мне одним сообщением" : "At the end, tell me in one message")
          expect(p.split("\n").length, ext.id).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
          expect(p, ext.id).not.toMatch(/[—–]/)
        }
      }
    }
    expect(setupPrompt("ru", "claude", byId("rss"), "Alexandr_Palchikov")).toMatch(/^Я веду Telegram-канал @Alexandr_Palchikov и блог на SeoMeow: https:\/\/alexandr-palchikov\.seomeow\.com\./)
  })

  it("carries the page's steps, the note and every setting with its choices and default", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        const p = setupPrompt(lang, "claude", ext, "Alexandr_Palchikov")
        const guide = guideFor(ext)
        const firstStep = guide.steps.map((s) => s[lang]).find((s) => !/^(Подключи Telegram-канал|Connect your Telegram channel)/.test(s))
        if (firstStep) expect(p, ext.id).toContain(firstStep.replace(/https:\/\/<(канал|channel)>\.seomeow\.com/g, "https://alexandr-palchikov.seomeow.com").replace(/<(канал|channel)>\.seomeow\.com/g, "alexandr-palchikov.seomeow.com"))
        for (const line of settingsLines(ext, lang)) expect(p, ext.id).toContain(line)
        expect(p, ext.id).toContain("https://alexandr-palchikov.seomeow.com/dashboard/extensions")
      }
    }
    const insights = setupPrompt("ru", "claude", byId("insights"), "")
    expect(insights).toContain("(по умолчанию:")
    expect(settingsLines(byId("comments"), "ru")).toContain("- Минимальная длина комментария: число от 0 до 500 (по умолчанию: 10)")
    expect(settingsLines(byId("comments"), "ru")).toContain("- Скрывать ссылки в комментариях: да / нет (по умолчанию: да)")
  })

  it("the MCP line is optional and last; the body never asks the chat to run a tool first", () => {
    for (const ext of registry.extensions) {
      const p = setupPrompt("ru", "claude", ext, "Alexandr_Palchikov")
      const firstMcp = p.indexOf("Если у тебя есть доступ к MCP SeoMeow")
      expect(firstMcp, ext.id).toBeGreaterThan(p.indexOf("В конце скажи мне одним сообщением"))
      expect(p, ext.id).not.toContain("Подключи MCP SeoMeow")
    }
  })

  it("is honest: the chat changes nothing; core has nothing to turn on; planned cannot be turned on and has nothing to check", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        const p = setupPrompt(lang, "claude", ext, "Alexandr_Palchikov")
        expect(p, ext.id).toMatch(lang === "ru" ? /Ты ничего не меняешь на канале сам/ : /You change nothing on the channel yourself/)
      }
    }
    for (const id of CORE_IDS) {
      const p = setupPrompt("ru", "claude", byId(id), "Alexandr_Palchikov")
      expect(p, id).toContain("включать тут нечего: расширение уже работает")
      expect(p, id).toContain("«Основа, всегда включено»")
      expect(p, id).not.toContain("Хочу подключить")
    }
    for (const ext of registry.extensions.filter((e) => e.status === "planned")) {
      const p = setupPrompt("ru", "claude", ext, "Alexandr_Palchikov")
      expect(p, ext.id).toContain("включить его пока нельзя и проверить на блоге нечего")
      expect(p, ext.id).toContain("Хочу подготовиться к расширению")
      expect(p, ext.id).not.toContain("как проверить на блоге")
      expect(p, ext.id).not.toContain("Хочу подключить")
    }
  })
})

describe("chat links", () => {
  it("open the chat with the prompt typed in, encoded so that it comes back intact", () => {
    const prompt = "Я веду канал & блог? #1 «тест» 100%"
    const gpt = chatLink("chatgpt", prompt)
    expect(gpt.prefilled).toBe(true)
    expect(gpt.href.startsWith("https://chatgpt.com/?q=")).toBe(true)
    expect(new URL(gpt.href).searchParams.get("q")).toBe(prompt)
    const claude = chatLink("claude", prompt)
    expect(claude.href.startsWith("https://claude.ai/new?q=")).toBe(true)
    expect(new URL(claude.href).searchParams.get("q")).toBe(prompt)
  })

  it("past PREFILL_URL_MAX only open the chat: the page copies the prompt for a paste", () => {
    const long = "я".repeat(2000)
    expect(chatLink("chatgpt", long)).toEqual({ href: "https://chatgpt.com/", prefilled: false })
    expect(chatLink("claude", long)).toEqual({ href: "https://claude.ai/new", prefilled: false })
    for (const ext of registry.extensions) {
      const data = connectData(ext, "ru", "Alexandr_Palchikov")
      for (const link of Object.values(data.chats)) {
        if (link.prefilled) expect(link.href.length).toBeLessThanOrEqual(PREFILL_URL_MAX)
        else expect(link.href).toMatch(/^https:\/\/(chatgpt\.com\/|claude\.ai\/new)$/)
      }
    }
  })
})

describe("the extension page", () => {
  it("has one main button in the header and «Доработать под себя» only lower down", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        const html = renderDetail(registry, ext.id, lang)
        const head = html.slice(html.indexOf('<header class="detail-head">'), html.indexOf("</header>"))
        expect(head.match(/<button/g)?.length, ext.id).toBe(1)
        expect(head, ext.id).toContain("data-connect-jump")
        expect(head, ext.id).not.toContain("data-dev-open")
        expect(head, ext.id).not.toContain("data-setup-open")
        expect(html.indexOf('id="connect"'), ext.id).toBeLessThan(html.indexOf("authors-title"))
        expect(html.indexOf('id="connect"'), ext.id).toBeGreaterThan(html.indexOf("detail-media"))
        expect(html.split('data-dev-open="customize"').length - 1, ext.id).toBeGreaterThanOrEqual(2)
      }
    }
    expect(renderDetail(registry, "max-export", "ru")).toContain(">Подключить<")
    expect(renderDetail(registry, "translate", "ru")).toContain(">Подготовиться<")
    expect(renderDetail(registry, "comments", "ru")).toContain(">Подключить<")
    expect(renderDetail(registry, "sitemap", "ru")).toContain(">Уже работает<")
  })

  it("three steps: channel, the folded prompt with copy and chat links, the dashboard with the channel", () => {
    const html = renderConnect(byId("max-export"), "ru", "alpha")
    expect(html).toContain("Подключить за 3 шага")
    expect(html).toContain("Твой канал")
    expect(html).toContain('value="alpha"')
    expect(html).toContain("Скопируй и вставь в ИИ-чат")
    expect(html).toContain('data-prompt-fold data-open="false"')
    expect(html).toContain('aria-expanded="false" aria-controls="connect-prompt">Показать целиком')
    expect(html).toContain("data-connect-copy")
    expect(html).toContain("Открыть в ChatGPT")
    expect(html).toContain("Открыть в Claude")
    expect(html).toContain('role="status" aria-live="polite" data-connect-status')
    expect(html).toContain("Включи в кабинете")
    expect(html).toContain("ИИ-чат подскажет, какие настройки выбрать; переключатель и сохранение - в кабинете.")
    expect(html).toContain('href="https://alpha.seomeow.com/dashboard/extensions"')
    expect(html).not.toContain('data-setup-tool="cursor"')
    const none = renderConnect(byId("max-export"), "ru", "")
    expect(none).toContain(`href="${LOGIN_URL.replaceAll("&", "&amp;")}" target="_blank" rel="noopener" data-connect-dashboard`)
    expect(none).toContain("Впиши канал в шаге 1")
    const bad = renderConnect(byId("max-export"), "ru", "a b")
    expect(bad).toContain('aria-invalid="true"')
    expect(bad).toContain("Не похоже на имя канала")
  })

  it("planned: step 3 says it cannot be turned on yet and has no dashboard button", () => {
    for (const ext of registry.extensions.filter((e) => e.status === "planned")) {
      const html = renderConnect(ext, "ru", "alpha")
      expect(html, ext.id).toContain("Подготовиться к запуску")
      expect(html, ext.id).toContain("Включить пока нельзя - расширение в разработке.")
      expect(html, ext.id).not.toContain("data-connect-dashboard")
      expect(html, ext.id).toContain("data-connect-copy")
    }
  })

  it("core: one line «Уже работает на каждом блоге» with a link to check, no three steps", () => {
    for (const id of CORE_IDS) {
      const html = renderConnect(byId(id), "ru", "alpha")
      expect(html, id).toContain("Уже работает на каждом блоге")
      expect(html, id).not.toContain("data-connect-copy")
      expect(html, id).not.toContain('class="flow"')
    }
    expect(renderConnect(byId("sitemap"), "ru", "alpha")).toContain('href="https://alpha.seomeow.com/sitemap.xml"')
    expect(renderConnect(byId("llms-txt"), "ru", "alpha")).toContain('href="https://alpha.seomeow.com/llms.txt"')
    expect(renderConnect(byId("ads-erid"), "ru", "alpha")).toContain('href="https://alpha.seomeow.com/dashboard"')
    expect(renderConnect(byId("sitemap"), "ru", "")).toContain("Посмотреть на примере")
  })

  it("auto-mode extensions say they are already on instead of «turn it on»", () => {
    const html = renderConnect(byId("indexnow"), "ru", "alpha")
    expect(html).toContain("Проверь в кабинете")
    expect(html).toContain("Уже включено само.")
  })
})

describe("the sample chat is built from the extension's own guide", () => {
  it("max-export: the author's prompt, the chat's plan from the steps, the dashboard switch", () => {
    const me = clip(setupPrompt("ru", "claude", byId("max-export"), "alpha").split("\n")[0]!, 120)
    const html = chatDemo(byId("max-export"), "ru", me)
    expect(html).toContain("Пример ответа")
    expect(html).toContain("Я веду Telegram-канал")
    expect(html).toContain("Открой кабинет блога, раздел «Расширения», карточку «Экспорт в MAX» и включи расширение.")
    expect(html).toContain("Добавь бота администратором в свой канал MAX.")
    expect(html).toContain("Готово. Открой кабинет → Расширения → включи «Экспорт в MAX».")
    expect(html).not.toContain("Подключи Telegram-канал к SeoMeow")
  })

  it("every sentence of the plan is the start of a guide step; planned and auto end honestly", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        const html = chatDemo(ext, lang, "x")
        const steps = guideFor(ext).steps.map((s) => s[lang])
        for (const [, item] of html.matchAll(/<li>([^<]*)<\/li>/g)) {
          const text = item!.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").replace(/…$/, "")
          expect(steps.some((s) => s.startsWith(text)), `${ext.id}: ${text}`).toBe(true)
        }
        if (ext.status === "planned") expect(html, ext.id).toContain(lang === "ru" ? "Включить пока нельзя" : "cannot be turned on yet")
      }
    }
    expect(chatDemo(byId("indexnow"), "ru", "x")).toContain("уже работает само")
  })

  it("clip cuts at a word boundary with an ellipsis", () => {
    expect(clip("короткий текст", 50)).toBe("короткий текст")
    const cut = clip("Я веду Telegram-канал и блог на SeoMeow, хочу подключить расширение", 30)
    expect(cut.length).toBeLessThanOrEqual(30)
    expect(cut.endsWith("…")).toBe(true)
  })
})

describe("connect block in a DOM", () => {
  beforeAll(() => {
    ;(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__ = true
  })
  afterEach(() => {
    location.hash = ""
  })

  // One app for the file: each mount adds its own document listeners, and a second one would
  // answer every click twice (a toggle would open and close).
  let mounted: { app: { render(): void }; root: HTMLElement } | undefined
  async function page() {
    if (!mounted) {
      const { mount } = await import("../src/app.js")
      document.body.innerHTML = `<main id="app"></main><dialog id="dev-modal"><div data-dev-modal-body></div></dialog>`
      const root = document.getElementById("app")!
      mounted = { app: mount(root, registry, "ru", {}, { feedbackBase: null }), root }
    }
    location.hash = "#/ext/max-export"
    mounted.app.render()
    return mounted
  }

  it("the channel updates the prompt, the chat links and the dashboard, and survives a move to another extension", async () => {
    const { app, root } = await page()
    const input = root.querySelector<HTMLInputElement>("[data-connect-channel]")!
    input.value = "@durov"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    expect(root.querySelector("[data-connect-prompt]")!.textContent).toContain("Я веду Telegram-канал @durov и блог на SeoMeow: https://durov.seomeow.com.")
    expect(root.querySelector<HTMLAnchorElement>("[data-connect-dashboard]")!.getAttribute("href")).toBe("https://durov.seomeow.com/dashboard/extensions")
    expect(root.querySelector<HTMLElement>("[data-connect-nochannel]")!.hidden).toBe(true)
    const gpt = root.querySelector<HTMLAnchorElement>('[data-connect-open="chatgpt"]')!
    const prompt = root.querySelector("[data-connect-prompt]")!.textContent!
    if (gpt.dataset.prefilled === "true") expect(new URL(gpt.href).searchParams.get("q")).toBe(prompt)
    else expect(gpt.getAttribute("href")).toBe("https://chatgpt.com/")
    expect(root.querySelector("[data-connect-me]")!.textContent).toContain("@durov")

    location.hash = "#/ext/rss"
    app.render()
    expect(root.querySelector<HTMLInputElement>("[data-connect-channel]")!.value).toBe("durov")
    expect(root.querySelector<HTMLAnchorElement>("[data-connect-dashboard]")!.getAttribute("href")).toBe("https://durov.seomeow.com/dashboard/extensions")
  })

  it("copy says what to do next in the step itself; «Показать целиком» unfolds the prompt", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    const { root } = await page()
    root.querySelector<HTMLButtonElement>("[data-connect-copy]")!.click()
    await vi.waitFor(() => expect(root.querySelector("[data-connect-status]")!.textContent).toBe("Скопировано. Открой свой ИИ-чат, вставь и отправь."))
    expect(writeText).toHaveBeenCalledWith(root.querySelector("[data-connect-prompt]")!.textContent)
    expect(root.querySelector("[data-connect-step3]")!.getAttribute("data-state")).toBe("next")

    const toggle = root.querySelector<HTMLButtonElement>("[data-prompt-toggle]")!
    toggle.click()
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(toggle.textContent).toBe("Свернуть")
    expect(root.querySelector("[data-prompt-fold]")!.getAttribute("data-open")).toBe("true")

    const claude = root.querySelector<HTMLAnchorElement>('[data-connect-open="claude"]')!
    claude.addEventListener("click", (event) => event.preventDefault())
    claude.click()
    await vi.waitFor(() => expect(root.querySelector("[data-connect-status]")!.textContent).toMatch(/Claude/))
  })

  it("the header button scrolls to the block and focuses the channel field", async () => {
    const { root } = await page()
    root.querySelector<HTMLButtonElement>("[data-connect-jump]")!.click()
    expect(document.activeElement).toBe(root.querySelector("[data-connect-channel]"))
  })
})
