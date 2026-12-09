// @vitest-environment happy-dom
/**
 * Fake-door analytics (src/fakedoor.ts): what one event holds and never holds, which buttons open
 * the request popup and which are only counted, and the popup itself in a DOM.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { INDEX_FILE } from "../../registry/scripts/paths.js"
import { renderHome, renderResults, EMPTY_FILTERS, type RegistryIndex } from "../src/render.js"
import { renderDetail } from "../src/render.js"
import { FAKE_DOOR_GROUP_URL } from "../src/config.js"
import { buildEvent, eventsUrl, isGated, NOTE_MAX, pageOf, referrerHost, renderFakeDoorBody, sendEvent, TRACKED_BUTTONS, utmFrom } from "../src/fakedoor.js"
import { demoExt, isDemoCta } from "../src/fakedoor-demo.js"
import { LANGS } from "../src/i18n.js"

const registry = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as RegistryIndex
const byId = (id: string) => registry.extensions.find((e) => e.id === id)!
const INDEX_HTML = readFileSync(join(import.meta.dirname, "..", "index.html"), "utf8")
const BASE = "https://api.example"

describe("one fake-door event", () => {
  const ctx = {
    href: "https://extensions.seomeow.com/?utm_source=tg&utm_campaign=launch&fbclid=x#/ext/translate?utm_medium=post",
    referrer: "https://www.google.com/search?q=seomeow+translate&secret=1",
    lang: "ru" as const,
    now: new Date("2026-12-09T10:00:00.000Z"),
  }

  it("holds the button, the extension, the page, the language, the referrer host, utm and the time; nothing else", () => {
    const event = buildEvent({ type: "click", button: "detail-connect", ext: "translate", gated: true }, ctx)
    expect(event).toEqual({
      v: 1,
      type: "click",
      button: "detail-connect",
      ext: "translate",
      page: "ext",
      lang: "ru",
      ref: "www.google.com",
      utm: { utm_source: "tg", utm_campaign: "launch", utm_medium: "post" },
      ts: "2026-12-09T10:00:00.000Z",
      gated: true,
    })
  })

  it("never carries an id, the full referrer, the address, cookies or the browser", () => {
    document.cookie = "probe=1"
    const json = JSON.stringify(buildEvent({ type: "join_click", button: "nav-cta", gated: true, note: "x" }, ctx))
    for (const banned of ["secret", "q=", "fbclid", "probe", "sid", "session", "visitor", "uid", "userAgent", "screen", "ip"]) {
      expect(json, banned).not.toContain(`"${banned}`)
    }
    expect(json).not.toContain("search?")
    expect(json).not.toContain("extensions.seomeow.com")
  })

  it("the typed text is trimmed and cut to 500 characters; empty text is left out", () => {
    const long = buildEvent({ type: "join_click", button: "nav-cta", gated: true, note: `  ${"а".repeat(800)}  ` }, ctx)
    expect(long.note).toHaveLength(NOTE_MAX)
    expect(buildEvent({ type: "join_click", button: "nav-cta", gated: true, note: "   " }, ctx)).not.toHaveProperty("note")
  })

  it("page kinds, referrer hosts and utm parse safely", () => {
    expect(pageOf("https://x.com/#/")).toBe("home")
    expect(pageOf("https://x.com/#/build")).toBe("build")
    expect(pageOf("https://x.com/demo/jobs/a/")).toBe("demo")
    expect(pageOf("https://x.com/docs/mcp.html")).toBe("other")
    expect(pageOf("not a url")).toBe("other")
    expect(referrerHost("")).toBe("")
    expect(referrerHost("android-app://org.telegram.messenger/")).toBe("")
    expect(referrerHost("https://t.me/s/channel?x=1")).toBe("t.me")
    expect(utmFrom(`https://x.com/?utm_source=${"s".repeat(300)}`).utm_source).toHaveLength(100)
  })
})

describe("sending", () => {
  const event = buildEvent({ type: "click", button: "nav-cta", gated: true }, { href: "https://x.com/", referrer: "", lang: "ru" })

  it("goes to <SITE_FEEDBACK_API_BASE>/events as a text/plain beacon", async () => {
    const sendBeacon = vi.fn(() => true)
    expect(sendEvent(event, `${BASE}/`, { sendBeacon })).toBe(true)
    expect(sendBeacon).toHaveBeenCalledTimes(1)
    const [url, blob] = sendBeacon.mock.calls[0] as unknown as [string, Blob]
    expect(url).toBe(`${BASE}/events`)
    expect(blob.type).toBe("text/plain;charset=utf-8")
    expect(JSON.parse(await blob.text())).toEqual(event)
  })

  it("does nothing without an address, without sendBeacon, or when it throws", () => {
    const sendBeacon = vi.fn(() => true)
    expect(eventsUrl(null)).toBeNull()
    expect(sendEvent(event, null, { sendBeacon })).toBe(false)
    expect(sendBeacon).not.toHaveBeenCalled()
    expect(sendEvent(event, BASE, {} as Navigator)).toBe(false)
    expect(sendEvent(event, BASE, { sendBeacon: () => { throw new Error("blocked") } })).toBe(false)
  })
})

describe("which presses open the popup", () => {
  it("connect, create and run-locally always; extension buttons only while the extension is not stable; examples and «Войти» never", () => {
    const beta = byId("translate")
    const stable = byId("sitemap")
    for (const id of ["nav-cta", "nav-build", "hero-connect", "hero-create", "empty-create", "detail-run-local"]) {
      expect(isGated(id, null), id).toBe(true)
      expect(isGated(id, stable), id).toBe(true)
    }
    for (const id of ["detail-connect", "connect-chat", "connect-dashboard", "connect-doc", "dev-customize", "forks-customize", "guide-action", "open-setup", "demo-setup"]) {
      expect(isGated(id, beta), id).toBe(true)
      expect(isGated(id, stable), id).toBe(false)
    }
    for (const id of ["detail-example", "example-item", "nav-login", "card-open", "connect-copy", "demo-cta"]) {
      expect(isGated(id, beta), id).toBe(false)
      expect(isGated(id, stable), id).toBe(false)
    }
    expect(isGated("unknown-button", beta)).toBe(false)
  })

  it("every data-track on the site is a known id, and every id is placed somewhere", () => {
    const html = [
      INDEX_HTML,
      ...LANGS.flatMap((lang) => [
        renderHome(registry, lang),
        renderResults(registry, lang, { ...EMPTY_FILTERS, query: "zzzz-no-such-extension" }),
        ...registry.extensions.map((e) => renderDetail(registry, e.id, lang)),
      ]),
    ].join("\n")
    const used = new Set([...html.matchAll(/data-track="([^"]+)"/g)].map((m) => m[1]!))
    for (const id of used) expect(Object.keys(TRACKED_BUTTONS), id).toContain(id)
    // open-setup and demo-setup are presses of a link (app.ts), demo-cta lives on the demo pages.
    const placed = Object.keys(TRACKED_BUTTONS).filter((id) => !["open-setup", "demo-setup", "demo-cta"].includes(id))
    for (const id of placed) expect([...used], id).toContain(id)
  })

  it("an extension button names its extension", () => {
    const html = renderDetail(registry, "translate", "ru")
    for (const m of html.matchAll(/<[^>]*data-track="([^"]+)"[^>]*>/g)) expect(m[0], m[1]).toContain('data-track-ext="translate"')
  })

  it("«Запустить у себя» is its own id, «Подключить» another", () => {
    const labels = registry.extensions.map((e) => {
      const html = renderDetail(registry, e.id, "ru")
      const jump = html.match(/<button[^>]*data-connect-jump[^>]*>([^<]*)/)!
      return { id: jump[0].match(/data-track="([^"]+)"/)![1], label: jump[1] }
    })
    for (const { id, label } of labels) {
      if (label === "Запустить у себя") expect(id).toBe("detail-run-local")
      else expect(id).toBe("detail-connect")
    }
  })
})

describe("the popup copy", () => {
  it("says closed access, links the group, has an optional field of 500 characters, says «ты», uses short dashes", () => {
    const html = renderFakeDoorBody("ru", FAKE_DOOR_GROUP_URL, "Перевод блога")
    expect(html).toContain("Расширение в закрытом доступе")
    expect(html).toContain("Подай заявку в закрытую OSS-группу SeoMeow в Telegram")
    expect(html).toContain(`href="${FAKE_DOOR_GROUP_URL}"`)
    expect(html).toContain('maxlength="500"')
    expect(html).toContain("Что хочешь сделать с этим расширением?")
    expect(html).toMatch(/aria-label="Закрыть"/)
    expect(html).not.toMatch(/[—–]|\bвы\b|\bВы\b/)
    expect(renderFakeDoorBody("en", FAKE_DOOR_GROUP_URL)).toContain("Closed access for now")
    expect(FAKE_DOOR_GROUP_URL).toBe("https://t.me/+QT3EZ5XkK2ZmNzQy")
  })
})

describe("demo pages", () => {
  it("count links back to the marketplace and to SeoMeow, with the extension", () => {
    const a = (href: string, attrs = "") => {
      const el = document.createElement("div")
      el.innerHTML = `<a href="${href}" ${attrs}>x</a>`
      return el.firstElementChild as HTMLAnchorElement
    }
    expect(isDemoCta(a("../../#/ext/crosspost?open=setup"))).toBe(true)
    expect(isDemoCta(a("https://seomeow.com"))).toBe(true)
    expect(isDemoCta(a("https://example.com/post/1"))).toBe(false)
    expect(isDemoCta(a("#", "data-connect"))).toBe(true)
    expect(demoExt("../../#/ext/insights?open=setup", "/demo/jobs/x/")).toBe("insights")
    expect(demoExt("https://seomeow.com", "/demo/jobs/x/")).toBe("jobs")
  })
})

describe("the popup in a DOM", () => {
  beforeAll(() => {
    ;(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__ = true
  })
  afterEach(() => {
    location.hash = ""
  })

  const sendBeacon = vi.fn((_url: string, _body: Blob) => true)
  let mounted: { app: { render(): void }; root: HTMLElement } | undefined
  async function page(hash: string) {
    if (!mounted) {
      const { mount } = await import("../src/app.js")
      document.body.innerHTML = `<header><a href="https://t.me/seomeowbot" target="_blank" rel="noopener" data-track="nav-cta">Подключить канал</a></header>
<main id="app"></main>
<dialog id="dev-modal"><div data-dev-modal-body></div></dialog>
<dialog id="fd-modal" class="modal modal-sm" aria-labelledby="fd-title"><div class="modal-body" data-fd-body></div></dialog>`
      const root = document.getElementById("app")!
      mounted = { app: mount(root, registry, "ru", {}, { feedbackBase: BASE, beacon: { sendBeacon } }), root }
    }
    sendBeacon.mockClear()
    location.hash = hash
    mounted.app.render()
    return mounted
  }
  const sent = async () => Promise.all(sendBeacon.mock.calls.map(async ([, blob]) => JSON.parse(await blob.text())))
  const fd = () => document.getElementById("fd-modal") as HTMLDialogElement

  it("a beta extension's «Подключить» opens the popup instead of scrolling; the request link is the conversion, with the text", async () => {
    const { root } = await page("#/ext/max-export")
    const storage = JSON.stringify({ ...localStorage })
    const cookies = document.cookie
    root.querySelector<HTMLButtonElement>('[data-track="detail-connect"]')!.click()
    expect(fd().open).toBe(true)
    expect(document.activeElement).not.toBe(root.querySelector("[data-connect-channel]"))
    expect(document.activeElement).toBe(fd().querySelector("[data-fd-join]"))
    expect(fd().textContent).toContain("Расширение в закрытом доступе")
    const note = fd().querySelector<HTMLTextAreaElement>("[data-fd-note]")!
    note.value = "Хочу перевести блог на английский"
    note.dispatchEvent(new Event("input", { bubbles: true }))
    expect(fd().querySelector("[data-fd-count]")!.textContent).toBe("33 / 500")
    const join = fd().querySelector<HTMLAnchorElement>("[data-fd-join]")!
    join.addEventListener("click", (e) => e.preventDefault())
    join.click()
    expect(fd().open).toBe(false)
    const events = await sent()
    expect(events.map((e) => e.type)).toEqual(["click", "popup_open", "join_click"])
    expect(events.every((e) => e.button === "detail-connect" && e.ext === "max-export")).toBe(true)
    expect(events[2].note).toBe("Хочу перевести блог на английский")
    expect(sendBeacon.mock.calls.every(([url]) => url === `${BASE}/events`)).toBe(true)
    // No cookies, nothing new in localStorage.
    expect(document.cookie).toBe(cookies)
    expect(JSON.stringify({ ...localStorage })).toBe(storage)
  })

  it("«Продолжить без заявки» does what the button does (here: jump to the connect block)", async () => {
    const { root } = await page("#/ext/max-export")
    root.querySelector<HTMLButtonElement>('[data-track="detail-connect"]')!.click()
    fd().querySelector<HTMLButtonElement>("[data-fd-continue]")!.click()
    expect(fd().open).toBe(false)
    expect(document.activeElement).toBe(root.querySelector("[data-connect-channel]"))
    expect((await sent()).map((e) => e.type)).toEqual(["click", "popup_open", "continue"])
  })

  it("closing (the cross or Esc) is counted with the typed text and returns focus", async () => {
    const { root } = await page("#/ext/max-export")
    const opener = root.querySelector<HTMLButtonElement>('[data-track="detail-connect"]')!
    opener.click()
    fd().querySelector<HTMLTextAreaElement>("[data-fd-note]")!.value = "дорого?"
    fd().querySelector<HTMLButtonElement>("[data-fd-close]")!.click()
    expect(fd().open).toBe(false)
    expect(document.activeElement).toBe(opener)
    const events = await sent()
    expect(events.at(-1)).toMatchObject({ type: "popup_close", note: "дорого?" })
  })

  it("a stable extension's «Посмотреть пример» and «Подключить» are only counted", async () => {
    // A live extension with one example and a plain «Подключить» (not a core one that already works).
    const stable = byId("youtube-transcript")
    expect(stable.status).toBe("stable")
    const { root } = await page(`#/ext/${stable.id}`)
    const example = root.querySelector<HTMLAnchorElement>('[data-track="detail-example"]')!
    example.addEventListener("click", (e) => e.preventDefault())
    example.click()
    expect(fd().open).toBe(false)
    root.querySelector<HTMLButtonElement>('[data-track="detail-connect"]')!.click()
    expect(fd().open).toBe(false)
    expect(document.activeElement).toBe(root.querySelector("[data-connect-channel]"))
    expect((await sent()).map((e) => [e.type, e.button, e.ext, e.gated])).toEqual([
      ["click", "detail-example", stable.id, false],
      ["click", "detail-connect", stable.id, false],
    ])
  })

  it("the header «Подключить канал» opens the popup without an extension name", async () => {
    await page("#/")
    document.querySelector<HTMLAnchorElement>('[data-track="nav-cta"]')!.click()
    expect(fd().open).toBe(true)
    expect(fd().textContent).toContain("Пока в закрытом доступе")
    expect(fd().querySelector(".fd-ext")).toBeNull()
    fd().querySelector<HTMLButtonElement>("[data-fd-close]")!.click()
    expect((await sent())[0]).toMatchObject({ type: "click", button: "nav-cta", ext: null, page: "home", gated: true })
  })

  it("a link to ?open=setup: the popup for a beta extension, the setup dialog for a stable one", async () => {
    await page("#/ext/translate?open=setup")
    expect(fd().open).toBe(true)
    expect(location.hash).toBe("#/ext/translate")
    expect((await sent())[0]).toMatchObject({ type: "click", button: "open-setup", ext: "translate", gated: true })
    fd().querySelector<HTMLButtonElement>("[data-fd-continue]")!.click()
    expect((document.getElementById("dev-modal") as HTMLDialogElement).open).toBe(true)
    ;(document.getElementById("dev-modal") as HTMLDialogElement).close()

    await page("#/ext/sitemap?open=setup")
    expect(fd().open).toBe(false)
    expect((document.getElementById("dev-modal") as HTMLDialogElement).open).toBe(true)
    ;(document.getElementById("dev-modal") as HTMLDialogElement).close()
  })
})
