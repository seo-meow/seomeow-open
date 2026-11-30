import type { ExtensionStatus } from "@seomeow/sdk"
import { type Installed, renderToolbar, type SiteMeta, type SortKey, TOPICS } from "./catalog.js"
import { defineSeoMeowFeed } from "@seomeow/embed"
import { AGENT_TOOLS, type AgentTool } from "./devprompt.js"
import { type Lang, LANGS, REPO_URL, STRINGS } from "./i18n.js"
import {
  channelBase,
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
  renderHome,
  renderResults,
  renderSnippet,
} from "./render.js"

const LANG_KEY = "seomeow-site-lang"
const THEME_KEY = "seomeow-site-theme"

function currentTheme(): "light" | "dark" {
  const set = document.documentElement.dataset.theme
  if (set === "light" || set === "dark") return set
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

/** Flips light/dark and remembers it; without a saved choice the system theme applies. */
export function toggleTheme(): void {
  const next = currentTheme() === "dark" ? "light" : "dark"
  document.documentElement.dataset.theme = next
  try {
    localStorage.setItem(THEME_KEY, next)
  } catch {
    // Not critical.
  }
  syncThemeToggle()
}

/** The theme button is a toggle: "Dark theme", pressed when the dark theme is on. */
export function syncThemeToggle(): void {
  document.querySelector("[data-theme-toggle]")?.setAttribute("aria-pressed", String(currentTheme() === "dark"))
}

/** Opens or closes the mobile menu (the burger is shown below 768px). */
export function setMobileNav(open: boolean): void {
  const toggle = document.querySelector<HTMLButtonElement>("[data-nav-toggle]")
  const panel = document.getElementById("mobile-nav")
  if (!toggle || !panel) return
  toggle.setAttribute("aria-expanded", String(open))
  panel.hidden = !open
}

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

export type Route = { page: "home"; category: string } | { page: "ext"; id: string } | { page: "build" }

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "")
  const [path = "", query = ""] = raw.split("?")
  const ext = path.match(/^\/ext\/(.+)$/)
  if (ext?.[1]) return { page: "ext", id: decodeURIComponent(ext[1]) }
  if (path === "/build") return { page: "build" }
  const cat = new URLSearchParams(query).get("cat") ?? ""
  const category = TOPICS.some((t) => t.key === cat) ? cat : ""
  return { page: "home", category }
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

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export interface App {
  render(): void
  setLang(lang: Lang): void
  openModal(mode: DevModalState["mode"], extId?: string): void
  readonly filters: Filters
}

/** Mounts the marketplace into `root` (the <main> element) with already-loaded registry data. */
export function mount(root: HTMLElement, registry: RegistryIndex, initialLang: Lang = readLang(), meta: SiteMeta = {}): App {
  let lang = initialLang
  const filters: Filters = { ...EMPTY_FILTERS }
  let lastPage = ""
  const modal: DevModalState = { ...DEFAULT_DEV_STATE, extId: registry.extensions[0]?.id ?? "" }
  const dialog = document.getElementById("dev-modal") as HTMLDialogElement | null
  const modalBody = dialog?.querySelector<HTMLElement>("[data-dev-modal-body]") ?? null
  let opener: HTMLElement | null = null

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
    if (modalBody) modalBody.innerHTML = renderDevModalBody(registry, lang, modal)
  }

  function openModal(mode: DevModalState["mode"], extId?: string, from?: HTMLElement): void {
    if (!dialog) return
    modal.mode = mode
    if (extId) modal.extId = extId
    opener = from ?? null
    renderModal()
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal()
    } else dialog.setAttribute("open", "")
    modalBody?.querySelector<HTMLElement>("[data-copy-prompt]")?.focus()
  }

  function closeModal(): void {
    if (!dialog) return
    if (typeof dialog.close === "function") dialog.close()
    else dialog.removeAttribute("open")
  }

  dialog?.addEventListener("close", () => opener?.focus())
  dialog?.addEventListener("keydown", (event) => trapFocus(dialog, event))
  // A click on the backdrop closes the modal.
  dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) closeModal()
  })
  document.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement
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
    set("[data-i18n=footer]", t.footer)
    set("[data-i18n=nav-cta]", t.navCta)
    const theme = document.querySelector<HTMLButtonElement>("[data-theme-toggle]")
    if (theme) {
      theme.setAttribute("aria-label", t.themeToggle)
      theme.title = t.themeToggle
    }
    syncThemeToggle()
    document.querySelector("[data-i18n-label=nav-label]")?.setAttribute("aria-label", t.navLabel)
    document.querySelector("[data-nav-toggle]")?.setAttribute("aria-label", t.menuLabel)
    const toggle = document.querySelector<HTMLButtonElement>("[data-lang-toggle]")
    if (toggle) {
      // The visible text ("EN") starts the accessible name, and the button speaks the language it offers.
      toggle.textContent = lang === "ru" ? "EN" : "RU"
      toggle.lang = lang === "ru" ? "en" : "ru"
      toggle.setAttribute("aria-label", t.langSwitchLabel)
      toggle.title = t.langSwitch
    }
    document.querySelectorAll<HTMLAnchorElement>("[data-repo]").forEach((a) => (a.href = REPO_URL))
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
      root.innerHTML = renderDetail(registry, route.id, lang)
      wireDetail()
    } else {
      root.innerHTML = renderBuild(lang, registry, modal)
    }
    document.querySelectorAll<HTMLAnchorElement>("[data-nav]").forEach((a) => {
      const active = (a.dataset.nav === "build") === (route.page === "build")
      if (active) a.setAttribute("aria-current", "page")
      else a.removeAttribute("aria-current")
    })
    if (pageKey !== lastPage) {
      if (lastPage) {
        window.scrollTo?.(0, 0)
        root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true })
      }
      lastPage = pageKey
    }
  }

  function wireDetail(): void {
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
        ? copy.closest("[data-devkit]")?.querySelector("[data-dev-prompt]")
        : copy.parentElement?.querySelector("code")
      const code = source?.textContent ?? ""
      void copyText(code).then((ok) => {
        const t = STRINGS[lang]
        copy.textContent = ok ? t.copied : t.copyFailed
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
        setTimeout(() => (copy.textContent = t.copy), 2000)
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
  document.querySelector("[data-theme-toggle]")?.addEventListener("click", () => {
    toggleTheme()
    root.querySelector("[data-embed-preview] seomeow-feed")?.setAttribute("theme", currentTheme())
  })
  document.querySelector("[data-lang-toggle]")?.addEventListener("click", () => {
    app.setLang(document.documentElement.lang === "ru" ? "en" : "ru")
  })
  window.addEventListener("hashchange", () => {
    setMobileNav(false)
    app.render()
  })
  app.render()
}

if (typeof window !== "undefined" && !(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__) {
  void start()
}
