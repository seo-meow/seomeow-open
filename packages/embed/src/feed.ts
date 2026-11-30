import { channelBaseUrl, postUrl, resolveUrl } from "@seomeow/sdk"
import type { ChannelInfo, PostItem, PostPage } from "@seomeow/sdk"
import { STYLES } from "./styles.js"

type Lang = "ru" | "en"

const TEXT = {
  ru: {
    subscribe: "Подписаться в Telegram",
    all: "Все посты",
    loading: "Загружаем посты…",
    error: "Не удалось загрузить посты канала.",
    retry: "Повторить",
    empty: "В канале пока нет постов.",
    off: "Лента отключена автором.",
    openBlog: "Открыть блог",
    posts: "Посты канала",
    subscribers: (n: number) => `${n.toLocaleString("ru-RU")} подписчиков`,
  },
  en: {
    subscribe: "Subscribe on Telegram",
    all: "All posts",
    loading: "Loading posts…",
    error: "Could not load the channel's posts.",
    retry: "Try again",
    empty: "No posts in this channel yet.",
    off: "The author has turned this feed off.",
    openBlog: "Open the blog",
    posts: "Channel posts",
    subscribers: (n: number) => `${n.toLocaleString("en-US")} subscribers`,
  },
} as const

const MAX_LIMIT = 20
const DESCRIPTION_LENGTH = 160

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  for (const child of children) if (child !== null) node.append(child)
  return node
}

/**
 * Whether the channel has the embed extension on, from the blog's public `GET /api/v1/extensions`
 * (`{ "<id>": { "enabled": true, "public": {…} } }`, enabled extensions only). Only a well-formed
 * answer without `embed` turns the feed off. A 404 (extensions are not running on that server), an
 * error or a malformed body keeps the feed on: the posts are public anyway, and a widget that worked
 * before the extensions existed keeps working.
 */
export function embedEnabled(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return true
  const embed = (body as Record<string, unknown>).embed
  return Boolean(embed && typeof embed === "object" && (embed as Record<string, unknown>).enabled === true)
}

function safeHttpUrl(value: string | null | undefined): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

function externalLink(href: string, attrs: Record<string, string>, ...children: (Node | string)[]): HTMLAnchorElement {
  return el("a", { href, target: "_blank", rel: "noopener", ...attrs }, ...children)
}

/**
 * `<seomeow-feed channel="username" limit="5" theme="light|dark|auto" lang="ru|en">`
 *
 * Renders the latest posts of a SeoMeow channel in Shadow DOM. Fetches only when the element
 * approaches the viewport, sends no cookies, links every card to the post's canonical blog page.
 */
export class SeoMeowFeed extends HTMLElement {
  static readonly observedAttributes = ["channel", "limit", "theme", "lang"]

  private readonly root: ShadowRoot
  private observer: IntersectionObserver | null = null
  private visible = false
  private request = 0

  constructor() {
    super()
    this.root = this.attachShadow({ mode: "open" })
  }

  connectedCallback(): void {
    if (!this.hasAttribute("theme")) this.setAttribute("theme", "auto")
    if (this.visible) return void this.load()
    if (typeof IntersectionObserver === "undefined") {
      this.visible = true
      return void this.load()
    }
    this.renderStatus(this.text.loading, true)
    this.observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        this.observer?.disconnect()
        this.observer = null
        this.visible = true
        void this.load()
      },
      { rootMargin: "200px" }
    )
    this.observer.observe(this)
  }

  disconnectedCallback(): void {
    this.observer?.disconnect()
    this.observer = null
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.visible || name === "theme") return
    void this.load()
  }

  /** `lang` attribute, else the page language; Russian by default. */
  get language(): Lang {
    const own = this.getAttribute("lang") ?? document.documentElement.lang ?? ""
    return own.toLowerCase().startsWith("en") ? "en" : "ru"
  }

  private get text() {
    return TEXT[this.language]
  }

  private get limit(): number {
    const value = Number.parseInt(this.getAttribute("limit") ?? "5", 10)
    return Number.isFinite(value) ? Math.min(Math.max(value, 1), MAX_LIMIT) : 5
  }

  /** Fetches channel and posts, then renders. Public for tests and manual refresh. */
  async load(): Promise<void> {
    const channel = this.getAttribute("channel")
    if (!channel) return this.renderStatus(this.text.error, false)
    const request = ++this.request
    let base: string
    try {
      base = channelBaseUrl(channel)
    } catch {
      return this.renderStatus(this.text.error, false)
    }
    const get = async <T>(path: string): Promise<T> => {
      const response = await fetch(`${base}/api/v1${path}`, {
        credentials: "omit",
        headers: { accept: "application/json" },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return (await response.json()) as T
    }
    // All three in parallel; the extensions answer decides what to show.
    const enabled = get<unknown>("/extensions").then(embedEnabled, () => true)
    const data = Promise.all([get<ChannelInfo>("/channel"), get<PostPage>(`/posts?page=0&size=${this.limit}`)])
    try {
      if (!(await enabled)) {
        const info = await data.then(([channelInfo]) => channelInfo, () => null)
        if (request !== this.request) return
        this.renderOff(base, info)
        this.dispatchEvent(new CustomEvent("seomeow:disabled"))
        return
      }
      const [info, page] = await data
      if (request !== this.request) return
      this.render(base, info, page.posts.slice(0, this.limit))
      this.dispatchEvent(new CustomEvent("seomeow:load", { detail: { posts: page.posts.length } }))
    } catch (error) {
      if (request !== this.request) return
      this.renderStatus(this.text.error, false, true)
      this.dispatchEvent(new CustomEvent("seomeow:error", { detail: { error } }))
    }
  }

  private shell(...children: Node[]): void {
    this.root.replaceChildren(el("style", {}, STYLES), ...children)
  }

  /** Loading, empty and error states. A network error offers "Try again" (an invalid channel does not). */
  private renderStatus(message: string, busy: boolean, retry = false): void {
    const status = el("div", { class: "status", role: "status", "aria-busy": String(busy) }, el("span", {}, message))
    if (retry) {
      const button = el("button", { type: "button", class: "retry" }, this.text.retry)
      button.addEventListener("click", () => {
        this.renderStatus(this.text.loading, true)
        // Keep focus inside the widget while it reloads.
        this.root.querySelector<HTMLElement>(".status")?.setAttribute("tabindex", "-1")
        this.root.querySelector<HTMLElement>(".status")?.focus()
        void this.load()
      })
      status.append(button)
    }
    this.shell(status)
  }

  /**
   * The author turned the embed extension off: a quiet line and a link to the blog, no posts, no
   * error. Sites that still carry the code keep a working link instead of a broken block.
   */
  private renderOff(base: string, info: ChannelInfo | null): void {
    const t = this.text
    const blogUrl = safeHttpUrl(info?.baseLink) ?? base
    const name = info?.name ? (this.language === "en" ? ` “${info.name}”` : ` «${info.name}»`) : ""
    const label = `${t.openBlog}${name} →`
    this.shell(
      el("div", { class: "status off", role: "status" }, el("span", {}, t.off), externalLink(blogUrl, { class: "all" }, label))
    )
  }

  private render(base: string, info: ChannelInfo, posts: PostItem[]): void {
    const t = this.text
    const blogUrl = safeHttpUrl(info.baseLink) ?? base
    const tgUrl = safeHttpUrl(info.tgLink)
    const avatar = info.image
      ? el("img", { class: "avatar", src: resolveUrl(blogUrl, info.image), alt: "", width: "40", height: "40", loading: "lazy", decoding: "async" })
      : null

    const header = el(
      "header",
      { class: "head" },
      avatar,
      el(
        "div",
        { class: "who" },
        externalLink(blogUrl, { class: "name" }, info.name),
        el("span", { class: "meta" }, t.subscribers(info.subscribers))
      ),
      tgUrl ? externalLink(tgUrl, { class: "subscribe" }, t.subscribe) : null
    )

    const dateFormat = new Intl.DateTimeFormat(this.language === "en" ? "en-US" : "ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    })

    const list = el("ul", { class: "list", role: "list" })
    for (const post of posts) {
      const href = postUrl(blogUrl, post.slug)
      const title = post.title?.trim() || truncate(post.summary, 80)
      const description = post.description?.trim() || post.summary
      const date = new Date(post.lastModifiedAt)
      const image = post.previewImage
        ? el("img", { class: "cover", src: resolveUrl(blogUrl, post.previewImage), alt: "", loading: "lazy", decoding: "async" })
        : null
      list.append(
        el(
          "li",
          {},
          el(
            "article",
            { class: image ? "card has-image" : "card" },
            image,
            el(
              "div",
              { class: "body" },
              Number.isNaN(date.getTime())
                ? null
                : el("time", { class: "date", datetime: post.lastModifiedAt }, dateFormat.format(date)),
              el("h3", { class: "title" }, externalLink(href, { class: "link" }, title)),
              el("p", { class: "desc" }, truncate(description, DESCRIPTION_LENGTH))
            )
          )
        )
      )
    }

    const content = posts.length > 0 ? list : el("p", { class: "status" }, t.empty)
    const footer = el("footer", { class: "foot" }, externalLink(blogUrl, { class: "all" }, `${t.all} →`))
    this.shell(el("section", { class: "feed", "aria-label": `${t.posts}: ${info.name}` }, header, content, footer))
  }
}

export const TAG_NAME = "seomeow-feed"

/** Registers `<seomeow-feed>` once; safe to call many times. */
export function defineSeoMeowFeed(): void {
  if (typeof customElements !== "undefined" && !customElements.get(TAG_NAME)) {
    customElements.define(TAG_NAME, SeoMeowFeed)
  }
}
