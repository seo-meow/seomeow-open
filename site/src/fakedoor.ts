/**
 * Fake-door analytics: which buttons people press, and who asks to get in.
 *
 * Every tracked button carries `data-track="<id>"` (and `data-track-ext="<extension id>"` when it
 * belongs to one extension). A press sends one anonymous event with navigator.sendBeacon to
 * `<SITE_FEEDBACK_API_BASE>/events` (workers/fake-door receives it). Buttons of extensions that are
 * not open yet (status other than stable), "Подключить канал", "Создать расширение", "Сделать своё"
 * and "Запустить у себя" open a popup instead of their usual action: a request to join the closed
 * SeoMeow OSS group in Telegram, with an optional "what do you want to do" field. The rest
 * ("Посмотреть пример", live extensions, «Войти») are only counted and work as usual.
 *
 * What an event holds: the button id, the extension id, the page kind, the language, the referrer's
 * host name (never the full address), utm_* from the address, the time and, in the popup, the typed
 * text. What it never holds: cookies, IP, a visitor or session id, anything from localStorage, the
 * user agent or screen size. No address configured, or no sendBeacon: nothing is sent, the buttons
 * and the popup work the same.
 */
import type { ExtensionManifest } from "@seomeow/sdk"
import type { Lang } from "./i18n.js"
import { STRINGS } from "./i18n.js"

export const EVENT_TYPES = ["click", "popup_open", "join_click", "continue", "popup_close"] as const
export type EventType = (typeof EVENT_TYPES)[number]

export const PAGES = ["home", "ext", "build", "demo", "other"] as const
export type Page = (typeof PAGES)[number]

export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const
export type UtmKey = (typeof UTM_KEYS)[number]

export const NOTE_MAX = 500
const UTM_MAX = 100

/**
 * Every tracked button, its place and whether it opens the popup:
 *   always       the popup on every press
 *   not-stable   the popup when the extension's status is not stable (beta, planned)
 *   never        counted only
 * The ids are stable: the report groups by them, so renaming one splits its history.
 */
export const TRACKED_BUTTONS = {
  "nav-cta": { gate: "always", where: "header: Подключить канал" },
  "nav-build": { gate: "always", where: "header and phone menu: Сделать своё" },
  "nav-login": { gate: "never", where: "header: Войти" },
  "hero-connect": { gate: "always", where: "catalog hero: Подключить канал" },
  "hero-create": { gate: "always", where: "catalog hero: Создать расширение" },
  "empty-create": { gate: "always", where: "empty search result: Создать расширение" },
  "card-open": { gate: "never", where: "catalog card: name and Подключить / Открыть" },
  "detail-connect": { gate: "not-stable", where: "extension page header: Подключить" },
  "detail-run-local": { gate: "always", where: "extension page header: Запустить у себя" },
  "detail-example": { gate: "never", where: "extension page: Посмотреть пример" },
  "example-item": { gate: "never", where: "extension page: one case in the examples menu" },
  "connect-chat": { gate: "not-stable", where: "connect block: open an AI chat" },
  "connect-copy": { gate: "never", where: "connect block: copy the prompt" },
  "connect-dashboard": { gate: "not-stable", where: "connect block: Открыть кабинет" },
  "connect-doc": { gate: "not-stable", where: "connect block: Запусти у себя, the instructions" },
  "guide-action": { gate: "not-stable", where: "connect details: the extension's own action" },
  "dev-customize": { gate: "not-stable", where: "developer block: Доработать под себя" },
  "forks-customize": { gate: "not-stable", where: "versions block: Доработать под себя" },
  "open-setup": { gate: "not-stable", where: "a link to #/ext/<id>?open=setup (docs, shared links)" },
  "demo-setup": { gate: "not-stable", where: "the same link followed from a demo page" },
  "demo-cta": { gate: "never", where: "demo pages (/demo/*): Запусти у себя, Подключить к своему каналу" },
} as const satisfies Record<string, { gate: "always" | "not-stable" | "never"; where: string }>

export type ButtonId = keyof typeof TRACKED_BUTTONS

/** Does this press open the popup? Unknown ids are counted only. */
export function isGated(button: string, ext?: Pick<ExtensionManifest, "status"> | null): boolean {
  const entry = (TRACKED_BUTTONS as Record<string, { gate: string }>)[button]
  if (!entry) return false
  if (entry.gate === "always") return true
  if (entry.gate === "never") return false
  return !!ext && ext.status !== "stable"
}

export interface FakeDoorEvent {
  v: 1
  type: EventType
  button: string
  ext: string | null
  page: Page
  lang: Lang
  /** Host name of the referrer, "" when there is none. */
  ref: string
  utm: Partial<Record<UtmKey, string>>
  /** ISO time of the press (the receiver keeps its own time too). */
  ts: string
  gated: boolean
  note?: string
}

/** The page kind from the address: a demo page, an extension page, the build page or the catalog. */
export function pageOf(href: string): Page {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return "other"
  }
  if (/\/demo\//.test(url.pathname)) return "demo"
  if (/\/docs\//.test(url.pathname)) return "other"
  if (url.hash.startsWith("#/ext/")) return "ext"
  if (url.hash.startsWith("#/build")) return "build"
  return "home"
}

/** The referrer's host name only: no path, no query, nothing for an empty or broken value. */
export function referrerHost(referrer: string): string {
  if (!referrer) return ""
  try {
    const url = new URL(referrer)
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname.slice(0, 100) : ""
  } catch {
    return ""
  }
}

/** utm_* from the address (query, or the query after the hash route), each trimmed to 100 characters. */
export function utmFrom(href: string): Partial<Record<UtmKey, string>> {
  const out: Partial<Record<UtmKey, string>> = {}
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return out
  }
  const hashQuery = url.hash.includes("?") ? url.hash.slice(url.hash.indexOf("?") + 1) : ""
  for (const params of [new URLSearchParams(hashQuery), url.searchParams]) {
    for (const key of UTM_KEYS) {
      const value = params.get(key)?.trim()
      if (value) out[key] = value.slice(0, UTM_MAX)
    }
  }
  return out
}

/** The text field, trimmed and cut to 500 characters; undefined when empty. */
export function cleanNote(text: string | undefined): string | undefined {
  const note = (text ?? "").trim().slice(0, NOTE_MAX)
  return note || undefined
}

export interface EventInput {
  type: EventType
  button: string
  ext?: string | null
  gated: boolean
  note?: string
}

export interface EventContext {
  href: string
  referrer: string
  lang: Lang
  now?: Date
}

/** One event from a press and the page it happened on. Only the fields listed in FakeDoorEvent. */
export function buildEvent(input: EventInput, ctx: EventContext): FakeDoorEvent {
  const event: FakeDoorEvent = {
    v: 1,
    type: input.type,
    button: input.button.slice(0, 40),
    ext: input.ext ? input.ext.slice(0, 64) : null,
    page: pageOf(ctx.href),
    lang: ctx.lang,
    ref: referrerHost(ctx.referrer),
    utm: utmFrom(ctx.href),
    ts: (ctx.now ?? new Date()).toISOString(),
    gated: input.gated,
  }
  const note = cleanNote(input.note)
  if (note) event.note = note
  return event
}

/** `<base>/events`, or null when the build has no address (then nothing is sent). */
export function eventsUrl(base: string | null | undefined): string | null {
  return base ? `${base.replace(/\/+$/, "")}/events` : null
}

type Beacon = Pick<Navigator, "sendBeacon">

/**
 * Sends the event with sendBeacon as text/plain (a simple request: no preflight, no cookies, it
 * survives leaving the page). Returns false and does nothing else when there is no address, no
 * sendBeacon or the browser refuses.
 */
export function sendEvent(event: FakeDoorEvent, base: string | null | undefined, nav: Beacon | undefined = globalThis.navigator): boolean {
  const url = eventsUrl(base)
  if (!url || !nav || typeof nav.sendBeacon !== "function") return false
  try {
    return nav.sendBeacon(url, new Blob([JSON.stringify(event)], { type: "text/plain;charset=UTF-8" }))
  } catch {
    return false
  }
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c)
}

const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>'

/** The popup's content: title, one line, the optional field, the join link, a quiet way on. */
export function renderFakeDoorBody(lang: Lang, groupUrl: string, extName?: string): string {
  const t = STRINGS[lang]
  const label = extName ? t.fdNoteLabel : t.fdNoteLabelGeneric
  return `<div class="modal-head">
  <h2 id="fd-title">${esc(extName ? t.fdTitleExt : t.fdTitle)}</h2>
  <button type="button" class="icon-btn" data-fd-close aria-label="${esc(t.fdClose)}">${CLOSE_ICON}</button>
</div>
${extName ? `<p class="fd-ext">${esc(extName)}</p>` : ""}
<p class="modal-lead">${esc(t.fdLead)}</p>
<label class="field fd-field" for="fd-note"><span>${esc(label)} <span class="muted">${esc(t.fdOptional)}</span></span>
  <textarea id="fd-note" name="note" rows="3" maxlength="${NOTE_MAX}" data-fd-note aria-describedby="fd-note-hint"></textarea>
</label>
<p class="hint field-hint" id="fd-note-hint"><span>${esc(t.fdNoteHint)}</span><span class="counter" data-fd-count>${esc(t.fdCounter(0))}</span></p>
<div class="fd-actions">
  <a class="btn btn-primary btn-lg" href="${esc(groupUrl)}" target="_blank" rel="noopener" data-fd-join>${esc(t.fdJoin)}</a>
  <button type="button" class="fd-continue" data-fd-continue>${esc(t.fdContinue)}</button>
</div>`
}

export interface FakeDoorOptions {
  /** The events address base (SITE_FEEDBACK_API_BASE); null sends nothing. */
  base: string | null
  groupUrl: string
  lang: () => Lang
  /** The extension by id, for its status and name. */
  findExt: (id: string) => ExtensionManifest | undefined
  /** The extension's name in the current language. */
  extName: (ext: ExtensionManifest) => string
  dialog: HTMLDialogElement | null
  beacon?: Beacon
}

export interface FakeDoor {
  /** The capture-phase click handler: counts the press and opens the popup for gated buttons. */
  onClick(event: MouseEvent): void
  /**
   * A press that is not a click (a link to ?open=setup): counts it and, when gated, opens the popup
   * with `proceed` as the way on. Returns true when the popup took over.
   */
  press(button: ButtonId, extId: string | null, proceed: () => void, from?: HTMLElement | null): boolean
  /** Sends one event with the current page, language and referrer. */
  track(input: EventInput): void
}

/** Wires the listeners and the popup. `document` and `location` are the page's own. */
export function createFakeDoor(options: FakeDoorOptions): FakeDoor {
  const { dialog } = options
  let bypass: HTMLElement | null = null
  let current: { button: string; ext: string | null; proceed: () => void; opener: HTMLElement | null; done: boolean } | null = null
  /** The typed text at the moment the popup is dismissed (Esc, the cross, the backdrop). */
  let noteAtClose: string | undefined

  function track(input: EventInput): void {
    const event = buildEvent(input, { href: location.href, referrer: document.referrer, lang: options.lang() })
    sendEvent(event, options.base, options.beacon)
  }

  function note(): string | undefined {
    return cleanNote(dialog?.querySelector<HTMLTextAreaElement>("[data-fd-note]")?.value)
  }

  function open(button: string, extId: string | null, proceed: () => void, opener: HTMLElement | null): void {
    if (!dialog) return proceed()
    const ext = extId ? options.findExt(extId) : undefined
    const body = dialog.querySelector<HTMLElement>("[data-fd-body]")
    if (body) body.innerHTML = renderFakeDoorBody(options.lang(), options.groupUrl, ext ? options.extName(ext) : undefined)
    current = { button, ext: extId, proceed, opener, done: false }
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal()
    } else dialog.setAttribute("open", "")
    dialog.querySelector<HTMLElement>("[data-fd-join]")?.focus()
    track({ type: "popup_open", button, ext: extId, gated: true })
  }

  function close(): void {
    if (!dialog) return
    if (typeof dialog.close === "function") dialog.close()
    else {
      dialog.removeAttribute("open")
      dialog.dispatchEvent(new Event("close"))
    }
  }

  dialog?.addEventListener("close", () => {
    const was = current
    current = null
    if (!was) return
    // Closed without joining: the typed text still counts (it says what people wanted).
    if (!was.done) track({ type: "popup_close", button: was.button, ext: was.ext, gated: true, note: noteAtClose })
    noteAtClose = undefined
    was.opener?.focus()
  })
  dialog?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement
    if (target === dialog || target.closest("[data-fd-close]")) {
      noteAtClose = note()
      close()
      return
    }
    if (!current) return
    if (target.closest("[data-fd-join]")) {
      // The link opens the group on its own; this is the conversion.
      track({ type: "join_click", button: current.button, ext: current.ext, gated: true, note: note() })
      current.done = true
      close()
      return
    }
    if (target.closest("[data-fd-continue]")) {
      const { proceed, button, ext } = current
      track({ type: "continue", button, ext, gated: true, note: note() })
      current.done = true
      current.opener = null
      close()
      proceed()
    }
  })
  dialog?.addEventListener("cancel", () => {
    noteAtClose = note()
  })
  dialog?.addEventListener("input", (event) => {
    const field = event.target as HTMLTextAreaElement
    if (!field.matches?.("[data-fd-note]")) return
    const counter = dialog.querySelector("[data-fd-count]")
    if (counter) counter.textContent = STRINGS[options.lang()].fdCounter(field.value.length)
  })

  function onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null
    const el = target?.closest?.<HTMLElement>("[data-track]")
    if (!el) return
    if (bypass === el) {
      // The way on from the popup: the button does its usual job, already counted.
      bypass = null
      return
    }
    const button = el.dataset.track ?? ""
    const extId = el.dataset.trackExt || document.querySelector<HTMLElement>("[data-detail-id]")?.dataset.detailId || null
    const ext = extId ? options.findExt(extId) : undefined
    const gated = isGated(button, ext)
    track({ type: "click", button, ext: extId, gated })
    if (!gated || !dialog) return
    // A new-tab or modified click on a link is left alone (counted above).
    if (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    event.stopImmediatePropagation()
    open(button, extId, () => {
      bypass = el
      el.click()
    }, el)
  }

  function press(button: ButtonId, extId: string | null, proceed: () => void, from: HTMLElement | null = null): boolean {
    const ext = extId ? options.findExt(extId) : undefined
    const gated = isGated(button, ext)
    track({ type: "click", button, ext: extId, gated })
    if (!gated || !dialog) return false
    open(button, extId, proceed, from)
    return true
  }

  return { onClick, press, track }
}
