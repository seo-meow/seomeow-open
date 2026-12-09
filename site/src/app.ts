import type { ExtensionStatus } from "@seomeow/sdk"
import { type Installed, renderToolbar, type SiteMeta, type SortKey, TOPICS } from "./catalog.js"
import { defineSeoMeowFeed } from "@seomeow/embed"
import { copyText, currentTheme, setMobileNav, toggleTheme } from "./chrome.js"
import { AGENT_TOOLS, type AgentTool } from "./devprompt.js"
import { FAKE_DOOR_GROUP_URL, FEEDBACK_API_BASE, LOGIN_URL, SHOW_GITHUB_LINKS } from "./config.js"
import { createFakeDoor, type FakeDoor } from "./fakedoor.js"
import { displayName } from "./guides.js"
import { docHref, setDistBase } from "./docs.js"
import { type Lang, LANGS, REPO_URL, STRINGS } from "./i18n.js"
import { type ChatKey, CHAT_LINKS } from "./devprompt.js"
import {
  channelBase,
  connectData,
  EMPTY_FILTERS,
  type Filters,
  type RegistryIndex,
  renderBuild,
  renderChannelLinks,
  renderDetail,
  DEFAULT_DEV_STATE,
  renderDevKit,
  renderDevModalBody,
  type DevModalState,
  DEFAULT_SETUP_STATE,
  feedbackRequest,
  type FeedbackInput,
  type FeedbackType,
  renderHome,
  renderResults,
  renderSetupKit,
  renderSetupModalBody,
  renderSnippet,
  type SetupState,
  validateFeedback,
} from "./render.js"

const LANG_KEY = "seomeow-site-lang"

export { setMobileNav, toggleTheme } from "./chrome.js"
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

/** Keeps Tab and Shift+Tab inside an open modal dialog (the browser would let focus reach its own UI). */
export function trapFocus(dialog: HTMLElement, event: KeyboardEvent): void {
  if (event.key !== "Tab") return
  const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
  const first = items[0]
  const last = items[items.length - 1]
  if (!first || !last) return
  const active = document.activeElement
  if (event.shiftKey && (active === first || !dialog.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

/** A modal opened by a link: #/ext/<id>?open=setup or ?open=customize. */
export type ModalLink = "setup" | "customize"

export type Route =
  | { page: "home"; category: string; search?: true }
  | { page: "ext"; id: string; open?: ModalLink }
  | { page: "build" }

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "")
  const [path = "", query = ""] = raw.split("?")
  const ext = path.match(/^\/ext\/(.+)$/)
  if (ext?.[1]) {
    const open = new URLSearchParams(query).get("open")
    let id = ext[1]
    try {
      id = decodeURIComponent(ext[1])
    } catch {
      // A broken escape (#/ext/%) is an unknown extension, not a blank page.
    }
    return open === "setup" || open === "customize" ? { page: "ext", id, open } : { page: "ext", id }
  }
  if (path === "/build") return { page: "build" }
  const params = new URLSearchParams(query)
  const cat = params.get("cat") ?? ""
  const category = TOPICS.some((t) => t.key === cat) ? cat : ""
  // #/?search: the header search button (and Ctrl/Cmd+K) lands on the catalog search field.
  return params.has("search") ? { page: "home", category, search: true } : { page: "home", category }
}

function readLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY)
    if (saved && (LANGS as string[]).includes(saved)) return saved as Lang
  } catch {
    // Storage blocked: Russian by default.
  }
  return "ru"
}

function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {
    // Not critical.
  }
}

export interface App {
  render(): void
  setLang(lang: Lang): void
  openModal(mode: DevModalState["mode"], extId?: string): void
  openSetup(extId: string): void
  readonly filters: Filters
}

/** Where the feedback form posts and how; injected in tests. */
export interface MountOptions {
  feedbackBase?: string | null
  fetch?: typeof fetch
  /** sendBeacon for the fake-door events (src/fakedoor.ts); the browser's own by default. */
  beacon?: Pick<Navigator, "sendBeacon">
}

/** Mounts the marketplace into `root` (the <main> element) with already-loaded registry data. */
export function mount(
  root: HTMLElement,
  registry: RegistryIndex,
  initialLang: Lang = readLang(),
  meta: SiteMeta = {},
  options: MountOptions = {},
): App {
  let lang = initialLang
  const feedbackBase = options.feedbackBase === undefined ? FEEDBACK_API_BASE : options.feedbackBase
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  let modalKind: "dev" | "setup" = "dev"
  const setup: SetupState = { ...DEFAULT_SETUP_STATE, extId: registry.extensions[0]?.id ?? "" }
  const filters: Filters = { ...EMPTY_FILTERS }
  let lastPage = ""
  const modal: DevModalState = { ...DEFAULT_DEV_STATE, extId: registry.extensions[0]?.id ?? "" }
  const dialog = document.getElementById("dev-modal") as HTMLDialogElement | null
  const modalBody = dialog?.querySelector<HTMLElement>("[data-dev-modal-body]") ?? null
  let opener: HTMLElement | null = null
  // Fake-door analytics: counts presses of [data-track] buttons, gated ones open the request popup.
  // Registered first and in the capture phase, so a gated press stops before the button's own handler.
  const fakeDoor: FakeDoor = createFakeDoor({
    base: feedbackBase,
    groupUrl: FAKE_DOOR_GROUP_URL,
    lang: () => lang,
    findExt: (id) => registry.extensions.find((e) => e.id === id),
    extName: (ext) => displayName(ext, lang),
    dialog: document.getElementById("fd-modal") as HTMLDialogElement | null,
    beacon: options.beacon,
  })
  document.addEventListener("click", (event) => fakeDoor.onClick(event), true)

  /** Re-renders every developer kit on screen (the modal and the build page) from `modal` state. */
  function refreshKits(from?: HTMLElement | null, focusSelector?: string): void {
    const caret = from instanceof HTMLInputElement ? from.selectionStart : null
    const host = from?.closest("[data-devkit]")?.parentElement ?? null
    document.querySelectorAll<HTMLElement>("[data-devkit]").forEach((kit) => {
      kit.outerHTML = renderDevKit(registry, lang, modal)
    })
    if (host && focusSelector) {
      const next = host.querySelector<HTMLElement>(focusSelector)
      next?.focus()
      if (next instanceof HTMLInputElement && caret !== null) next.setSelectionRange(caret, caret)
    }
  }

  function renderModal(): void {
    if (!modalBody) return
    modalBody.innerHTML = modalKind === "setup" ? renderSetupModalBody(registry, lang, setup) : renderDevModalBody(registry, lang, modal)
  }

  function refreshSetup(from?: HTMLElement | null, focusSelector?: string): void {
    const caret = from instanceof HTMLInputElement ? from.selectionStart : null
    document.querySelectorAll<HTMLElement>("[data-setupkit]").forEach((kit) => {
      kit.outerHTML = renderSetupKit(registry, lang, setup)
    })
    if (focusSelector) {
      const next = modalBody?.querySelector<HTMLElement>(focusSelector)
      next?.focus()
      if (next instanceof HTMLInputElement && caret !== null) next.setSelectionRange(caret, caret)
    }
  }

  /** The connect block follows the channel field: prompt, chat links, dashboard. */
  function updateConnect(section: HTMLElement): void {
    const ext = registry.extensions.find((e) => e.id === section.dataset.ext)
    if (!ext) return
    const t = STRINGS[lang]
    const data = connectData(ext, lang, setup.channel)
    const code = section.querySelector("[data-connect-prompt]")
    if (code) code.textContent = data.prompt
    for (const key of Object.keys(CHAT_LINKS) as ChatKey[]) {
      const link = section.querySelector<HTMLAnchorElement>(`[data-connect-open="${key}"]`)
      if (!link) continue
      link.href = data.chats[key].href
      link.dataset.prefilled = String(data.chats[key].prefilled)
    }
    const dashboard = section.querySelector<HTMLAnchorElement>("[data-connect-dashboard]")
    if (dashboard) dashboard.href = data.dashboard
    const input = section.querySelector<HTMLInputElement>("[data-connect-channel]")
    if (input && input.value.trim().replace(/^@/, "") !== setup.channel) input.value = setup.channel
    if (data.invalid) input?.setAttribute("aria-invalid", "true")
    else input?.removeAttribute("aria-invalid")
    const error = section.querySelector("[data-connect-error]")
    if (error) error.textContent = data.invalid ? t.channelInvalid : ""
  }

  /** Lights up step `n`: the steps before it are done, the ones after it wait. */
  function setConnectStep(section: HTMLElement, n: number): void {
    section.querySelectorAll<HTMLElement>("[data-connect-step]").forEach((step) => {
      const i = Number(step.dataset.connectStep)
      if (i < n) step.dataset.state = "done"
      else if (i === n) step.dataset.state = "active"
      else delete step.dataset.state
    })
  }

  /** Copies the connect prompt; on failure selects it and unfolds it for a manual copy. */
  function copyConnectPrompt(section: HTMLElement, done: (ok: boolean) => void): void {
    const t = STRINGS[lang]
    const source = section.querySelector("[data-connect-prompt]")
    void copyText(source?.textContent ?? "").then((ok) => {
      if (!ok && source) {
        const range = document.createRange()
        range.selectNodeContents(source)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        section.querySelector("[data-prompt-fold]")?.setAttribute("data-open", "true")
        const toggle = section.querySelector<HTMLElement>("[data-prompt-toggle]")
        toggle?.setAttribute("aria-expanded", "true")
        if (toggle) toggle.textContent = t.connectCollapse
      }
      done(ok)
    })
  }

  function announce(section: HTMLElement, text: string): void {
    const status = section.querySelector("[data-connect-status]")
    if (status) status.textContent = text
  }

  /** Keeps the address shareable: #/ext/<id>?open=setup while the modal is open, #/ext/<id> after. */
  function syncModalHash(open: ModalLink | null, extId: string): void {
    const route = parseRoute(location.hash)
    if (route.page !== "ext" || route.id !== extId) return
    const next = `#/ext/${encodeURIComponent(extId)}${open ? `?open=${open}` : ""}`
    if (location.hash !== next) history.replaceState(null, "", next)
  }

  function showDialog(): void {
    if (!dialog) return
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal()
    } else dialog.setAttribute("open", "")
    modalBody?.querySelector<HTMLElement>("[data-copy-prompt]")?.focus()
  }

  function openSetup(extId: string, from?: HTMLElement): void {
    if (!dialog) return
    modalKind = "setup"
    setup.extId = extId
    opener = from ?? null
    renderModal()
    showDialog()
    syncModalHash("setup", extId)
  }

  function openModal(mode: DevModalState["mode"], extId?: string, from?: HTMLElement): void {
    if (!dialog) return
    modalKind = "dev"
    modal.mode = mode
    if (extId) modal.extId = extId
    opener = from ?? null
    renderModal()
    showDialog()
    if (mode === "customize" && extId) syncModalHash("customize", extId)
  }

  function closeModal(): void {
    if (!dialog) return
    if (typeof dialog.close === "function") dialog.close()
    else dialog.removeAttribute("open")
  }

  dialog?.addEventListener("close", () => {
    const route = parseRoute(location.hash)
    if (route.page === "ext" && route.open) syncModalHash(null, route.id)
    opener?.focus()
  })
  dialog?.addEventListener("keydown", (event) => trapFocus(dialog, event))
  // A click on the backdrop closes the modal.
  dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) closeModal()
  })
  document.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement
    if (target.matches?.("[data-setup-channel]")) {
      setup.channel = target.value.trim()
      refreshSetup(target, "[data-setup-channel]")
      document.querySelectorAll<HTMLElement>("[data-connect]").forEach(updateConnect)
      return
    }
    if (target.matches?.("[data-connect-channel]")) {
      setup.channel = target.value.trim().replace(/^@/, "")
      const section = target.closest<HTMLElement>("[data-connect]")
      if (section) updateConnect(section)
      return
    }
    if (target.matches?.("[data-dev-id]")) {
      modal.newId = target.value.trim()
      refreshKits(target, "[data-dev-id]")
    }
  })
  document.addEventListener("change", (event) => {
    const target = event.target as HTMLSelectElement
    if (target.matches?.("[data-dev-ext-select]")) {
      modal.extId = target.value
      refreshKits(target, "[data-dev-ext-select]")
    }
  })
  document.addEventListener("keydown", (event) => {
    const openMenu = event.key === "Escape" ? document.querySelector<HTMLDetailsElement>("details[data-examples][open]") : null
    if (openMenu) {
      openMenu.open = false
      openMenu.querySelector<HTMLElement>("summary")?.focus()
      return
    }
    const setupTab = (event.target as HTMLElement).closest?.<HTMLElement>("[data-setup-tool]")
    if (setupTab && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      const i = AGENT_TOOLS.indexOf(setup.tool)
      const step = event.key === "ArrowRight" ? 1 : AGENT_TOOLS.length - 1
      setup.tool = AGENT_TOOLS[(i + step) % AGENT_TOOLS.length] ?? "claude"
      refreshSetup(setupTab, `[data-setup-tool="${setup.tool}"]`)
      return
    }
    const tab = (event.target as HTMLElement).closest?.<HTMLElement>("[data-dev-tool]")
    if (!tab || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return
    const i = AGENT_TOOLS.indexOf(modal.tool)
    const step = event.key === "ArrowRight" ? 1 : AGENT_TOOLS.length - 1
    modal.tool = AGENT_TOOLS[(i + step) % AGENT_TOOLS.length] ?? "claude"
    refreshKits(tab, `[data-dev-tool="${modal.tool}"]`)
  })

  function renderChrome(): void {
    const t = STRINGS[lang]
    document.documentElement.lang = lang
    document.title = t.siteTitle
    const set = (sel: string, text: string) => {
      document.querySelectorAll(sel).forEach((node) => (node.textContent = text))
    }
    set("[data-i18n=skip]", t.skip)
    set("[data-i18n=brand]", t.brandSuffix)
    set("[data-i18n=nav-catalog]", t.navCatalog)
    set("[data-i18n=nav-build]", t.navBuild)
    set("[data-i18n=nav-github]", t.navGithub)
    set("[data-i18n=nav-docs]", t.docsLink)
    document.querySelectorAll<HTMLAnchorElement>("[data-docs]").forEach((a) => (a.href = docHref("index")))
    set("[data-i18n=footer]", t.footer)
    set("[data-i18n=nav-cta]", t.navCta)
    set("[data-i18n=nav-cta-tail]", t.navCtaTail)
    set("[data-i18n=nav-login]", t.navLogin)
    set("[data-i18n=theme-full]", t.themeToggle)
    const named = (sel: string, label: string) => {
      const node = document.querySelector(sel)
      node?.setAttribute("aria-label", label)
      node?.setAttribute("title", label)
    }
    named("[data-theme-toggle]", t.themeToggle)
    named("[data-search]", t.navSearch)
    document.querySelectorAll<HTMLAnchorElement>("[data-login]").forEach((a) => (a.href = LOGIN_URL))
    document.querySelector("[data-i18n-label=nav-label]")?.setAttribute("aria-label", t.navLabel)
    document.querySelector("[data-nav-toggle]")?.setAttribute("aria-label", t.menuLabel)
    document.querySelectorAll<HTMLButtonElement>("[data-lang-toggle]").forEach((toggle) => {
      // Each button speaks the language it offers. The header one shows "EN" (which starts its
      // accessible name); the one in the phone menu shows the full name ("English").
      toggle.lang = lang === "ru" ? "en" : "ru"
      if (toggle.dataset.langToggle === "full") {
        toggle.textContent = t.langSwitch
        return
      }
      toggle.textContent = lang === "ru" ? "EN" : "RU"
      toggle.setAttribute("aria-label", t.langSwitchLabel)
      toggle.title = t.langSwitch
    })
    document.querySelectorAll<HTMLAnchorElement>("[data-repo]").forEach((a) => {
      a.href = REPO_URL
      // Shown only when the build turns GitHub links on (SITE_SHOW_GITHUB_LINKS).
      a.hidden = !SHOW_GITHUB_LINKS
    })
  }

  /** Re-renders results; the toolbar too unless the change came from typing in search. */
  function updateResults(keepToolbar = false): void {
    const results = root.querySelector("#results")
    if (results) results.innerHTML = renderResults(registry, lang, filters, meta)
    if (keepToolbar) return
    const toolbar = root.querySelector(".toolbar")
    const topics = root.querySelector(".topics")
    if (toolbar && topics) {
      const holder = document.createElement("div")
      holder.innerHTML = renderToolbar(registry, lang, filters)
      toolbar.replaceWith(holder.children[0]!)
      topics.replaceWith(holder.children[0]!)
    }
  }

  function render(): void {
    renderChrome()
    const route = parseRoute(location.hash)
    const pageKey = route.page === "ext" ? `ext:${route.id}` : route.page
    if (route.page === "home") {
      if (route.category) filters.category = route.category
      root.innerHTML = renderHome(registry, lang, filters, meta)
    } else if (route.page === "ext") {
      if (pageKey !== lastPage || !root.querySelector("[data-detail-id]")) {
        root.innerHTML = renderDetail(registry, route.id, lang, setup.channel)
        wireDetail()
      }
      const known = registry.extensions.some((e) => e.id === route.id)
      if (known && route.open && !dialog?.open) {
        if (route.open === "setup") {
          // A link to ?open=setup (a demo page, the docs, a shared address) is a press too.
          const fromDemo = /\/demo\//.test(document.referrer)
          const id = route.id
          const gated = fakeDoor.press(fromDemo ? "demo-setup" : "open-setup", id, () => openSetup(id))
          if (gated) syncModalHash(null, id)
          else openSetup(id)
        } else openModal("customize", route.id)
      }
    } else {
      root.innerHTML = renderBuild(lang, registry, modal)
    }
    document.querySelectorAll<HTMLAnchorElement>("[data-nav]").forEach((a) => {
      const active = (a.dataset.nav === "build") === (route.page === "build")
      if (active) a.setAttribute("aria-current", "page")
      else a.removeAttribute("aria-current")
    })
    if (route.page === "home" && route.search) {
      // Drop ?search so the next click on the search button is a new hash change.
      history.replaceState(null, "", route.category ? `#/?cat=${route.category}` : "#/")
      const field = root.querySelector<HTMLInputElement>("#q")
      field?.scrollIntoView?.({ block: "center" })
      field?.focus({ preventScroll: true })
      lastPage = pageKey
      return
    }
    if (pageKey !== lastPage) {
      if (lastPage) {
        window.scrollTo?.(0, 0)
        root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true })
      }
      lastPage = pageKey
    }
  }

  function wireFeedback(form: HTMLFormElement): void {
    const t = () => STRINGS[lang]
    const status = form.querySelector<HTMLElement>("[data-fb-status]")
    const submit = form.querySelector<HTMLButtonElement>("[data-fb-submit]")
    const text = form.querySelector<HTMLTextAreaElement>("textarea[name=text]")
    const counter = form.querySelector<HTMLElement>("[data-fb-count]")
    const setStatus = (message: string, kind: "ok" | "error" | "info") => {
      if (!status) return
      status.textContent = message
      status.dataset.kind = kind
      status.setAttribute("role", kind === "error" ? "alert" : "status")
    }
    const setError = (field: "text" | "telegram", message: string) => {
      const el = form.querySelector<HTMLElement>(`[data-fb-error="${field}"]`)
      if (el) el.textContent = message
      const input = form.querySelector<HTMLElement>(`[name=${field}]`)
      if (message) input?.setAttribute("aria-invalid", "true")
      else input?.removeAttribute("aria-invalid")
    }
    text?.addEventListener("input", () => {
      if (counter) counter.textContent = t().feedbackCounter(text.value.trim().length)
    })
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      const data = new FormData(form)
      const input: FeedbackInput = {
        type: (String(data.get("type") ?? "idea") as FeedbackType) || "idea",
        text: String(data.get("text") ?? ""),
        telegram: String(data.get("telegram") ?? ""),
        contact_ok: data.get("contact_ok") !== null,
        page_url: location.href.slice(0, 500),
        website: String(data.get("website") ?? ""),
      }
      const errors = validateFeedback(input)
      setError("text", errors.text ? t()[errors.text] : "")
      setError("telegram", errors.telegram ? t()[errors.telegram] : "")
      if (errors.text || errors.telegram) {
        form.querySelector<HTMLElement>(`[name=${errors.text ? "text" : "telegram"}]`)?.focus()
        setStatus("", "info")
        return
      }
      if (!feedbackBase) {
        setStatus(t().feedbackNotConfigured, "info")
        return
      }
      const request = feedbackRequest(feedbackBase, form.dataset.ext ?? "", input)
      if (submit) {
        submit.disabled = true
        submit.textContent = t().feedbackSending
      }
      setStatus("", "info")
      void doFetch(request.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: request.body,
        credentials: "omit",
        mode: "cors",
      })
        .then(async (response) => {
          if (response.ok) {
            form.reset()
            if (counter) counter.textContent = t().feedbackCounter(0)
            setStatus(t().feedbackSuccess, "ok")
            return
          }
          if (response.status === 429) return setStatus(t().feedbackRateLimited, "error")
          if (response.status === 400) {
            const body = (await response.json().catch(() => ({}))) as { field?: string }
            if (body.field === "telegram") setError("telegram", t().feedbackTelegramInvalid)
            else if (body.field === "text") setError("text", t().feedbackTextShort)
          }
          setStatus(t().feedbackError, "error")
        })
        .catch(() => setStatus(t().feedbackError, "error"))
        .finally(() => {
          if (submit) {
            submit.disabled = false
            submit.textContent = t().feedbackSubmit
          }
        })
    })
  }

  function wireDetail(): void {
    root.querySelectorAll<HTMLFormElement>("[data-feedback-form]").forEach(wireFeedback)
    const embedForm = root.querySelector<HTMLFormElement>("[data-embed-form]")
    root.querySelector("[data-embed-preview] seomeow-feed")?.setAttribute("theme", currentTheme())
    if (embedForm) {
      const update = () => {
        const data = new FormData(embedForm)
        const channel = String(data.get("channel") ?? "").trim()
        const limit = Number(data.get("limit") ?? 3)
        const theme = String(data.get("theme") ?? "auto") as "auto" | "light" | "dark"
        const hint = root.querySelector("[data-embed-hint]")
        const snippet = renderSnippet(channel, limit, theme, lang)
        const input = embedForm.querySelector<HTMLInputElement>("input[name=channel]")
        if (!channel || !snippet || !channelBase(channel)) {
          input?.setAttribute("aria-invalid", "true")
          if (hint) hint.textContent = STRINGS[lang].channelInvalid
          return
        }
        input?.removeAttribute("aria-invalid")
        if (hint) hint.textContent = STRINGS[lang].channelHint
        const code = root.querySelector("#embed-snippet")
        if (code) code.textContent = snippet
        const feed = root.querySelector("[data-embed-preview] seomeow-feed")
        if (feed) {
          // "auto" in the snippet follows the visitor's system; in the preview it follows this page.
          feed.setAttribute("theme", theme === "auto" ? currentTheme() : theme)
          feed.setAttribute("limit", String(limit))
          feed.setAttribute("channel", channel)
        }
      }
      embedForm.addEventListener("submit", (event) => {
        event.preventDefault()
        update()
      })
      embedForm.querySelectorAll("select").forEach((select) => select.addEventListener("change", update))
    }
    root.querySelectorAll<HTMLFormElement>("[data-channel-links]").forEach((form) => {
      form.addEventListener("submit", (event) => {
        event.preventDefault()
        const channel = String(new FormData(form).get("channel") ?? "").trim()
        const list = form.querySelector(".channel-links")
        const input = form.querySelector<HTMLInputElement>("input[name=channel]")
        const html = channel ? renderChannelLinks(channel, (form.dataset.paths ?? "").split(" "), (form.dataset.labels ?? "").split("|")) : ""
        if (list) list.innerHTML = html || `<li class="error">${STRINGS[lang].channelInvalid}</li>`
        if (html) input?.removeAttribute("aria-invalid")
        else input?.setAttribute("aria-invalid", "true")
      })
    })
  }

  // Delegated events survive re-renders.
  root.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement
    if (target.id === "q") {
      filters.query = target.value
      updateResults(true)
    }
  })
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement
    // The examples menu closes on a click outside it and after a case is opened.
    document.querySelectorAll<HTMLDetailsElement>("details[data-examples][open]").forEach((menu) => {
      if (!menu.contains(target) || target.closest(".examples-item")) menu.open = false
    })
    if (target.closest("[data-changelog-jump]")) {
      event.preventDefault()
      const section = document.getElementById("changelog")
      // Focus first: focusing during a smooth scroll stops it halfway.
      section?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true })
      section?.scrollIntoView?.({ block: "start", behavior: matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
      return
    }
    if (target.closest("[data-connect-jump]")) {
      const section = document.getElementById("connect")
      section?.scrollIntoView?.({ block: "start", behavior: matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
      const field = section?.querySelector<HTMLElement>("[data-connect-channel]") ?? section
      field?.focus({ preventScroll: true })
      return
    }
    const connectCopy = target.closest<HTMLElement>("[data-connect-copy]")
    if (connectCopy) {
      const section = connectCopy.closest<HTMLElement>("[data-connect]")
      if (section) {
        copyConnectPrompt(section, (ok) => {
          const t = STRINGS[lang]
          announce(section, ok ? t.connectCopiedStatus : t.copyFailed)
          if (!ok) return
          setConnectStep(section, 2)
          const label = connectCopy.querySelector("[data-connect-copy-label]")
          if (label) label.textContent = t.copied
          connectCopy.dataset.copied = "true"
        })
      }
      return
    }
    const connectOpen = target.closest<HTMLAnchorElement>("[data-connect-open]")
    if (connectOpen) {
      // The link opens the chat on its own. The prompt goes to the clipboard too (copied or not
      // before), so a chat that drops the prefilled text, or a link too long to carry it, needs a paste.
      const section = connectOpen.closest<HTMLElement>("[data-connect]")
      const prefilled = connectOpen.dataset.prefilled === "true"
      if (section) {
        copyConnectPrompt(section, (ok) => {
          const t = STRINGS[lang]
          const hint = prefilled ? t.connectPrefilledHint : ok ? t.connectPasteHint : t.copyFailed
          const line = section.querySelector("[data-connect-chat-hint]")
          if (line) {
            line.textContent = hint
            line.setAttribute("data-kind", ok || prefilled ? "next" : "error")
          }
          announce(section, hint)
          if (ok || prefilled) setConnectStep(section, 3)
        })
      }
      return
    }
    const promptToggle = target.closest<HTMLButtonElement>("[data-prompt-toggle]")
    if (promptToggle) {
      const fold = promptToggle.closest<HTMLElement>("[data-prompt-fold]")
      const open = fold?.dataset.open !== "true"
      fold?.setAttribute("data-open", String(open))
      promptToggle.setAttribute("aria-expanded", String(open))
      promptToggle.textContent = open ? STRINGS[lang].connectCollapse : STRINGS[lang].connectShowAll
      return
    }
    const setupOpen = target.closest<HTMLElement>("[data-setup-open]")
    if (setupOpen) {
      openSetup(setupOpen.dataset.setupExt ?? setup.extId, setupOpen)
      return
    }
    const setupTool = target.closest<HTMLElement>("[data-setup-tool]")
    if (setupTool) {
      setup.tool = (setupTool.dataset.setupTool as AgentTool) ?? "claude"
      refreshSetup(setupTool, `[data-setup-tool="${setup.tool}"]`)
      return
    }
    const open = target.closest<HTMLElement>("[data-dev-open]")
    if (open) {
      openModal(open.dataset.devOpen === "customize" ? "customize" : "new", open.dataset.devExt, open)
      return
    }
    if (target.closest("[data-dev-close]")) return closeModal()
    const tool = target.closest<HTMLElement>("[data-dev-tool]")
    if (tool) {
      modal.tool = (tool.dataset.devTool as AgentTool) ?? "claude"
      refreshKits(tool, `[data-dev-tool="${modal.tool}"]`)
      return
    }
    const mode = target.closest<HTMLElement>("[data-dev-mode]")
    if (mode) {
      modal.mode = mode.dataset.devMode === "customize" ? "customize" : "new"
      refreshKits(mode, `[data-dev-mode="${modal.mode}"]`)
      return
    }
    const chip = target.closest<HTMLButtonElement>("[data-category]")
    if (chip) {
      filters.category = chip.dataset.category ?? ""
      if (location.hash.includes("cat=")) history.replaceState(null, "", "#/")
      updateResults()
      return
    }
    const installed = target.closest<HTMLElement>("[data-installed]")
    if (installed) {
      filters.installed = (installed.dataset.installed ?? "all") as Installed
      updateResults()
      return
    }
    const status = target.closest<HTMLElement>("[data-status]")
    if (status) {
      filters.status = (status.dataset.status ?? "") as ExtensionStatus | ""
      updateResults()
      return
    }
    const sort = target.closest<HTMLElement>("[data-sort]")
    if (sort) {
      filters.sort = (sort.dataset.sort ?? "featured") as SortKey
      updateResults()
      return
    }
    // Close open menus on any outside click.
    root.querySelectorAll<HTMLDetailsElement>("details.menu[open]").forEach((menu) => {
      if (!menu.contains(target)) menu.open = false
    })
    if (target.closest("[data-reset]")) {
      Object.assign(filters, EMPTY_FILTERS)
      root.innerHTML = renderHome(registry, lang, filters, meta)
      root.querySelector<HTMLInputElement>("#q")?.focus()
      return
    }
    const copy = target.closest<HTMLButtonElement>("[data-copy], [data-copy-prompt]")
    if (copy) {
      const source = copy.hasAttribute("data-copy-prompt")
        ? copy.closest("[data-devkit], [data-setupkit]")?.querySelector("[data-dev-prompt]")
        : copy.parentElement?.querySelector("code")
      const code = source?.textContent ?? ""
      void copyText(code).then((ok) => {
        const t = STRINGS[lang]
        // A button with its own label (the quickstart card) changes only that label.
        const label = copy.querySelector<HTMLElement>("[data-copy-label]")
        const original = label?.textContent ?? ""
        if (label) label.textContent = ok ? t.copied : t.copyFailed
        else copy.textContent = ok ? t.copied : t.copyFailed
        if (!ok) {
          const range = document.createRange()
          const node = source
          if (node) {
            range.selectNodeContents(node)
            const selection = window.getSelection()
            selection?.removeAllRanges()
            selection?.addRange(range)
          }
        }
        setTimeout(() => {
          if (label) label.textContent = original
          else copy.textContent = t.copy
        }, 2000)
      })
    }
  })

  const app: App = {
    render,
    setLang(next: Lang) {
      lang = next
      saveLang(next)
      lastPage = ""
      render()
      if (dialog?.open) renderModal()
    },
    openModal,
    openSetup,
    get filters() {
      return filters
    },
  }
  return app
}

async function start(): Promise<void> {
  // Captured before any await: currentScript is only set while the script first runs.
  const script = document.currentScript as HTMLScriptElement | null
  if (document.readyState === "loading") {
    await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }))
  }
  const root = document.getElementById("app")
  if (!root) return
  defineSeoMeowFeed()
  const lang = readLang()
  document.documentElement.lang = lang
  // registry.json sits next to app.js (both in dist/), wherever the site is hosted.
  const base = script?.src ?? location.href
  let registry: RegistryIndex
  try {
    const response = await fetch(new URL("registry.json", base), { credentials: "omit", cache: "no-cache" })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    registry = (await response.json()) as RegistryIndex
  } catch {
    root.innerHTML = `<p class="load-error" role="alert">${STRINGS[lang].loadError}</p>`
    return
  }
  let meta: SiteMeta = {}
  try {
    const response = await fetch(new URL("meta.json", base), { credentials: "omit", cache: "no-cache" })
    if (response.ok) meta = (await response.json()) as SiteMeta
  } catch {
    // Optional: without it, "recently added" falls back to the catalog order.
  }
  // Doc pages and manifest files sit in dist/ next to app.js.
  if (script?.src) setDistBase(new URL(".", script.src).href)
  // A GitHub avatar that fails to load (no such login, offline) gives way to the monogram under it.
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target as HTMLElement
      if (img instanceof HTMLImageElement && img.hasAttribute("data-avatar")) img.hidden = true
    },
    true,
  )
  const app = mount(root, registry, lang, meta)
  document.querySelector("[data-nav-toggle]")?.addEventListener("click", (event) => {
    const button = event.currentTarget as HTMLElement
    setMobileNav(button.getAttribute("aria-expanded") !== "true")
  })
  document.getElementById("mobile-nav")?.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("a")) setMobileNav(false)
  })
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return
    const menu = document.querySelector<HTMLDetailsElement>("details.menu[open]")
    if (menu) {
      menu.open = false
      menu.querySelector("summary")?.focus()
      return
    }
    const toggle = document.querySelector<HTMLButtonElement>("[data-nav-toggle]")
    if (toggle?.getAttribute("aria-expanded") === "true") {
      setMobileNav(false)
      toggle.focus()
    }
  })
  document.querySelectorAll("[data-theme-toggle]").forEach((button) => button.addEventListener("click", () => {
    toggleTheme()
    root.querySelector("[data-embed-preview] seomeow-feed")?.setAttribute("theme", currentTheme())
  }))
  document.querySelectorAll("[data-lang-toggle]").forEach((button) =>
    button.addEventListener("click", () => {
      setMobileNav(false)
      app.setLang(document.documentElement.lang === "ru" ? "en" : "ru")
    }),
  )
  // Ctrl/Cmd+K opens the catalog search, as on the blog.
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault()
      location.hash = "#/?search"
    }
  })
  dropLoginReturnParams()
  window.addEventListener("hashchange", () => {
    setMobileNav(false)
    app.render()
  })
  app.render()
}

/** After «Войти» Keycloak returns with ?code=…&session_state=…&iss=…; the marketplace does not use them. */
export function dropLoginReturnParams(): void {
  const url = new URL(location.href)
  const keys = ["code", "state", "session_state", "iss"]
  if (!url.searchParams.has("code") || !url.searchParams.has("session_state")) return
  for (const key of keys) url.searchParams.delete(key)
  history.replaceState(null, "", url.pathname + url.search + url.hash)
}

if (typeof window !== "undefined" && !(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__) {
  void start()
}
