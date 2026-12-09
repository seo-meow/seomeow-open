// @vitest-environment happy-dom
/**
 * "Connect in 3 steps" on the extension page: one main button in the header, the block right under
 * the preview (channel, prompt to copy or open in a chat, dashboard), the sample chat built from the
 * extension's own guide, and a prompt an author can paste into an ordinary AI chat without MCP.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { INDEX_FILE } from "../../registry/scripts/paths.js"
import { LOGIN_URL } from "../src/config.js"
import { chatLink, PREFILL_URL_MAX, SETUP_PROMPT_MAX_LINES, settingsLines, setupPrompt } from "../src/devprompt.js"
import { CORE_IDS, displayName, guideFor } from "../src/guides.js"
import { LANGS } from "../src/i18n.js"
import { connectData, PLACEHOLDER_CHANNEL, type RegistryIndex, renderConnect, renderDetail, renderSetupModalBody } from "../src/render.js"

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
    // audio2text was the last planned extension; a planned copy of it keeps the «Подготовиться» check.
    const planned = { ...registry.extensions.find((e) => e.id === "audio2text")!, id: "planned-sample", status: "planned" as const }
    expect(renderDetail({ ...registry, extensions: [...registry.extensions, planned] }, "planned-sample", "ru")).toContain(">Подготовиться<")
    // Developer-only extensions (a service in this repository, nothing in the dashboard yet).
    expect(renderDetail(registry, "audio2text", "ru")).toContain(">Запустить у себя<")
    expect(renderDetail(registry, "comments", "ru")).toContain(">Запустить у себя<")
    expect(renderDetail(registry, "sitemap", "ru")).toContain(">Уже работает<")
  })

  it("three steps, one action each: copy the prompt, paste into a chat, open the dashboard", () => {
    const html = renderConnect(byId("max-export"), "ru", "alpha")
    expect(html).toContain("Подключить за 3 шага")
    const steps = html.split('class="flow-step"').slice(1) as [string, string, string]
    expect(steps).toHaveLength(3)
    // 1: the optional channel, the folded prompt, one copy button.
    expect(steps[0]).toContain("Скопируй промпт")
    expect(steps[0]).toContain('Твой канал <span class="muted">необязательно</span>')
    expect(steps[0]).toContain('placeholder="@mychannel"')
    expect(steps[0]).toContain('value="alpha"')
    expect(steps[0]).toContain('data-prompt-fold data-open="false"')
    expect(steps[0]).toContain('aria-expanded="false" aria-controls="connect-prompt">Показать целиком')
    expect(steps[0].match(/<button/g)).toHaveLength(2)
    expect(steps[0]).toContain("data-connect-copy")
    expect(steps[0]).toContain('data-state="active"')
    // 2: ChatGPT and Claude with their logos, "or any other".
    expect(steps[1]).toContain("Вставь в ИИ-чат")
    expect(steps[1]).toContain('data-connect-open="chatgpt"')
    expect(steps[1]).toContain('data-connect-open="claude"')
    expect(steps[1]).toContain("assets/brands/openai.svg")
    expect(steps[1]).toContain("assets/brands/claude.svg")
    expect(steps[1]).toContain(">ChatGPT</span>")
    expect(steps[1]).toContain("или в любой другой")
    // 3: the dashboard with the SeoMeow logo and the channel.
    expect(steps[2]).toContain("Включи в кабинете")
    expect(steps[2]).toContain("ИИ-чат подскажет, что выбрать.")
    expect(steps[2]).toContain('src="assets/seomeow-logo.png"')
    expect(steps[2]).toContain('href="https://alpha.seomeow.com/dashboard/extensions"')
    expect(html).toContain('role="status" aria-live="polite" data-connect-status')
    expect(html).not.toContain("chat-demo")
    expect(html).not.toContain("Alexandr_Palchikov")
    const none = renderConnect(byId("max-export"), "ru", "")
    expect(none).toContain(`href="${LOGIN_URL.replaceAll("&", "&amp;")}" target="_blank" rel="noopener" data-connect-dashboard`)
    const bad = renderConnect(byId("max-export"), "ru", "a b")
    expect(bad).toContain('aria-invalid="true"')
    expect(bad).toContain("Не похоже на имя канала. Пример: mychannel")
  })

  it("brand marks are in site/assets/brands with their source and license", () => {
    const dir = join(import.meta.dirname, "..", "assets", "brands")
    for (const file of ["openai.svg", "claude.svg"]) expect(readFileSync(join(dir, file), "utf8")).toMatch(/^<svg[^>]*viewBox="0 0 24 24"/)
    const readme = readFileSync(join(dir, "README.md"), "utf8")
    expect(readme).toContain("Simple Icons")
    expect(readme).toContain("CC0-1.0")
    expect(readFileSync(join(import.meta.dirname, "..", "..", "NOTICE"), "utf8")).toContain("Simple Icons")
    expect(PLACEHOLDER_CHANNEL).toBe("mychannel")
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

  it("auto-mode extensions say they are already on instead of «turn it on», and that the switch is beta", () => {
    const html = renderConnect(byId("indexnow"), "ru", "alpha")
    expect(html).toContain("Настрой в кабинете")
    expect(html).toContain("Включено на твоём блоге по умолчанию.")
    expect(html).toContain("заработают после запуска расширений (бета)")
    expect(html).not.toContain("В кабинете можно поменять настройки или выключить.")
    expect(html).toContain("data-connect-dashboard")
  })

  it("developer-only: «Для разработчиков» next to «Бета», step 3 runs the service, no dashboard button", () => {
    const ids = registry.extensions.filter((e) => guideFor(e).developer).map((e) => e.id).sort()
    expect(ids).toEqual(["audio2text", "avatar", "book", "comments", "crosspost", "custom-domain", "jobs", "site-sync", "translate"])
    for (const id of ids) {
      const ext = byId(id)
      expect(ext.status, id).toBe("beta")
      const html = renderConnect(ext, "ru", "alpha")
      expect(html, id).toContain("Запустить у себя за 3 шага")
      expect(html, id).toContain("<h3>Запусти у себя</h3>")
      if (id === "crosspost") expect(html, id).toContain("cd &lt;worktree&gt; &amp;&amp; npm install &amp;&amp; cd extensions/crosspost &amp;&amp; npm run demo")
      else expect(html, id).toContain(`git clone -b feat/phase-0 https://github.com/seo-meow/seomeow-open &amp;&amp; cd seomeow-open &amp;&amp; npm install &amp;&amp; cd extensions/${id} &amp;&amp; `)
      expect(html, id).toContain(`href="docs/extension-${id}.html" data-connect-doc`)
      expect(html, id).toContain("В кабинете появится после запуска командой SeoMeow.")
      expect(html, id).not.toContain("data-connect-dashboard")
      expect(html, id).not.toContain("Включи в кабинете")
      const page = renderDetail(registry, id, "ru")
      const badges = page.slice(page.indexOf('<div class="badges">'), page.indexOf("</header>"))
      expect(badges, id).toMatch(/<span class="pill status-beta">Бета<\/span><span class="pill pill-dev">Для разработчиков<\/span>/)
      expect(renderDetail(registry, id, "en"), id).toContain('<span class="pill pill-dev">For developers</span>')
    }
    // The demo command is the one that works: comments and site-sync are off until enabled.
    expect(renderConnect(byId("comments"), "ru", "")).toContain("cd extensions/comments &amp;&amp; npm run enable &amp;&amp; npm run demo")
    expect(renderConnect(byId("book"), "ru", "")).toContain("cd extensions/book &amp;&amp; npm run demo")
    // Everything else keeps the dashboard step and has no developer pill.
    for (const id of ["max-export", "rss", "embed", "is-ai-ready", "indexnow"]) {
      expect(renderConnect(byId(id), "ru", "alpha"), id).toContain("data-connect-dashboard")
      expect(renderDetail(registry, id, "ru"), id).not.toContain("pill-dev")
    }
  })
})

describe("no sample chat", () => {
  it("neither the page nor the setup modal shows the «how the chat answers» bubbles", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        expect(renderDetail(registry, ext.id, lang), ext.id).not.toMatch(/chat-demo|bubble/)
        expect(renderSetupModalBody(registry, lang, { tool: "claude", extId: ext.id, channel: "" }), ext.id).not.toMatch(/chat-demo|bubble/)
      }
    }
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
    const gpt = root.querySelector<HTMLAnchorElement>('[data-connect-open="chatgpt"]')!
    const prompt = root.querySelector("[data-connect-prompt]")!.textContent!
    if (gpt.dataset.prefilled === "true") expect(new URL(gpt.href).searchParams.get("q")).toBe(prompt)
    else expect(gpt.getAttribute("href")).toBe("https://chatgpt.com/")

    location.hash = "#/ext/rss"
    app.render()
    expect(root.querySelector<HTMLInputElement>("[data-connect-channel]")!.value).toBe("durov")
    expect(root.querySelector<HTMLAnchorElement>("[data-connect-dashboard]")!.getAttribute("href")).toBe("https://durov.seomeow.com/dashboard/extensions")
  })

  it("copy lights up step 2, a chat button lights up step 3 and says to paste; «Показать целиком» unfolds the prompt", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    const { root } = await page()
    const state = (n: number) => root.querySelector(`[data-connect-step="${n}"]`)!.getAttribute("data-state")
    expect([state(1), state(2), state(3)]).toEqual(["active", null, null])
    root.querySelector<HTMLButtonElement>("[data-connect-copy]")!.click()
    await vi.waitFor(() => expect(root.querySelector("[data-connect-status]")!.textContent).toBe("Скопировано. Шаг 2: вставь в ИИ-чат."))
    expect(writeText).toHaveBeenCalledWith(root.querySelector("[data-connect-prompt]")!.textContent)
    expect([state(1), state(2), state(3)]).toEqual(["done", "active", null])
    expect(root.querySelector("[data-connect-copy-label]")!.textContent).toBe("Скопировано")

    const toggle = root.querySelector<HTMLButtonElement>("[data-prompt-toggle]")!
    toggle.click()
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(toggle.textContent).toBe("Свернуть")
    expect(root.querySelector("[data-prompt-fold]")!.getAttribute("data-open")).toBe("true")

    const claude = root.querySelector<HTMLAnchorElement>('[data-connect-open="claude"]')!
    claude.addEventListener("click", (event) => event.preventDefault())
    writeText.mockClear()
    claude.click()
    await vi.waitFor(() => expect([state(1), state(2), state(3)]).toEqual(["done", "done", "active"]))
    expect(writeText).toHaveBeenCalledTimes(1)
    const hint = root.querySelector("[data-connect-chat-hint]")!.textContent
    expect(["Вставь (⌘V / Ctrl+V) и отправь", "Промпт уже в чате: проверь и отправь"]).toContain(hint)
  })

  it("a chat button copies the prompt itself when step 1 was skipped", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    const { root } = await page()
    location.hash = "#/ext/insights"
    mounted!.app.render()
    const gpt = root.querySelector<HTMLAnchorElement>('[data-connect-open="chatgpt"]')!
    gpt.addEventListener("click", (event) => event.preventDefault())
    gpt.click()
    await vi.waitFor(() => expect(root.querySelector('[data-connect-step="3"]')!.getAttribute("data-state")).toBe("active"))
    expect(writeText).toHaveBeenCalledWith(root.querySelector("[data-connect-prompt]")!.textContent)
  })

  it("the header button scrolls to the block and focuses the channel field", async () => {
    const { root } = await page()
    root.querySelector<HTMLButtonElement>("[data-connect-jump]")!.click()
    expect(document.activeElement).toBe(root.querySelector("[data-connect-channel]"))
  })
})
