/**
 * The comments service: a SeoMeow blog (through its public API and the SDK) + a comments source
 * + the installation state -> the discussion under each post, as HTML, JSON and JSON-LD.
 *
 * It talks to SeoMeow only through public surfaces: GET /api/v1/channel, /api/v1/posts and
 * /api/v1/posts/{slug} of the blog. No key, no cookies, no private API.
 *
 * Off by default: while the installation is off, every entry point answers "extension-off"
 * without calling the source or the blog, so nothing is fetched and nothing is rendered.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"

import { createClient, postUrl as blogPostUrl, SeoMeowError, type ChannelInfo, type SeoMeowClient } from "@seomeow/sdk"

import { AvatarStore, attachAvatars } from "./avatars.js"
import { buildView } from "./moderate.js"
import { resilientFetch } from "./net.js"
import {
  buildBlogPostingJsonLd,
  COMMENTS_CSS,
  escapeHtml,
  jsonLdScript,
  renderCommentsHtml,
  renderForSettings,
  renderTelegramWidget,
  type Lang,
} from "./render.js"
import { type CommentsSource, SourceError } from "./sources.js"
import type { Installation } from "./state.js"
import type { ThreadView } from "./types.js"

export class ExtensionOffError extends Error {
  readonly code = "extension-off"
  constructor() {
    super("the comments extension is off: run `npm run enable` (settings are kept while it is off)")
  }
}

export interface PostComments {
  slug: string
  postId: number
  title: string
  postUrl: string
  view: ThreadView
  /** What goes under the post for the current settings (widget or list, plus the CTA). */
  html: string
  /** The server-rendered list, whatever `view` is set to (for crawlers and the demo). */
  listHtml: string
  jsonLd: Record<string, unknown>
}

/** The Telegram post id of a blog slug ("205-some-title" -> 205), as the blog does it. */
export function telegramPostId(slug: string): number {
  const id = Number(slug.split("-")[0])
  if (!Number.isInteger(id) || id <= 0) throw new Error(`slug does not start with a Telegram post id: ${slug}`)
  return id
}

export interface CommentsServiceOptions {
  /** Blog: channel username, host or URL (see @seomeow/sdk channelBaseUrl). */
  blog: string
  source: CommentsSource
  installation: Installation
  fetch?: typeof fetch
  lang?: Lang
  /** Where the commenters' photos are kept (one per service; tests pass their own). */
  avatars?: AvatarStore
  /**
   * The public address of this service, for photo links (`<base>/avatars/<name>`). Empty: links
   * relative to the site root, right when the page is served by this service (`/`, `/embed`).
   */
  publicUrl?: string
}

export class CommentsService {
  readonly client: SeoMeowClient
  private channelInfo?: Promise<ChannelInfo>
  private readonly lang: Lang
  readonly avatars: AvatarStore

  constructor(private readonly options: CommentsServiceOptions) {
    this.client = createClient({ channel: options.blog, fetch: options.fetch ?? resilientFetch(), timeoutMs: 30_000 })
    this.lang = options.lang ?? "ru"
    this.avatars = options.avatars ?? new AvatarStore({ fetch: options.fetch })
  }

  get source(): CommentsSource {
    return this.options.source
  }

  channel(): Promise<ChannelInfo> {
    this.channelInfo ??= this.client.getChannel().catch((e: unknown) => {
      this.channelInfo = undefined
      throw e
    })
    return this.channelInfo
  }

  /** One post's discussion. Throws ExtensionOffError while off (before any request). */
  async forPost(slug: string): Promise<PostComments> {
    const { installation, source } = this.options
    if (!installation.isEnabled()) throw new ExtensionOffError()
    const settings = installation.settings()
    const [channel, post] = await Promise.all([this.channel(), this.client.getPost(slug)])
    const postId = telegramPostId(post.slug)
    const thread = await source.load({
      channel: channel.tgChannelName,
      postId,
      limit: Math.min(settings.max_per_post, 100),
      channelTitle: channel.name,
    })
    const moderated = buildView(thread, settings, installation.decisionsFor(postId), this.lang)
    const view = { ...moderated, comments: await attachAvatars(moderated.comments, this.avatars, this.options.publicUrl ?? "") }
    const url = blogPostUrl(channel.baseLink || this.client.baseUrl, post.slug)
    const title = post.title ?? post.slug
    return {
      slug: post.slug,
      postId,
      title,
      postUrl: url,
      view,
      html: renderForSettings(view, settings, this.lang),
      listHtml: renderCommentsHtml(view, this.lang),
      jsonLd: buildBlogPostingJsonLd(
        { url, headline: title, datePublished: post.createdAt, dateModified: post.lastModifiedAt, channelName: channel.name },
        view,
      ),
    }
  }

  /** The latest `count` posts with their discussions (one after another, to be gentle with t.me). */
  async latest(count: number): Promise<{ channel: ChannelInfo; posts: (PostComments | { slug: string; error: string })[] }> {
    if (!this.options.installation.isEnabled()) throw new ExtensionOffError()
    const channel = await this.channel()
    const page = await this.client.listPosts({ size: count })
    const posts: (PostComments | { slug: string; error: string })[] = []
    for (const item of page.posts.slice(0, count)) {
      try {
        posts.push(await this.forPost(item.slug))
      } catch (e) {
        posts.push({ slug: item.slug, error: (e as Error).message })
      }
    }
    return { channel, posts }
  }
}

/** A page that shows each post with its discussion: the demo and the visual check. */
export function demoPage(channel: ChannelInfo, posts: (PostComments | { slug: string; error: string })[], options: { widget: boolean; source: string }): string {
  const sections = posts.map((p) => {
    if ("error" in p) return `<article class="post"><h2>${escapeHtml(p.slug)}</h2><p class="err">Ошибка: ${escapeHtml(p.error)}</p></article>`
    const v = p.view
    const status =
      v.status === "no_discussion"
        ? "у канала нет группы обсуждений: показывается только кнопка"
        : `показано ${v.comments.length}, ещё в Telegram ${v.more}, скрыто правилами ${v.hidden.length}`
    return [
      `<article class="post">`,
      `<h2><a href="${escapeHtml(p.postUrl)}">${escapeHtml(p.title)}</a></h2>`,
      `<p class="status">Пост ${p.postId}: ${escapeHtml(status)}</p>`,
      p.listHtml || p.html,
      options.widget && v.status !== "no_discussion"
        ? `<details><summary>Официальный виджет Telegram для этого поста (рисует Telegram: имена и аватары как в Telegram)</summary>${renderTelegramWidget(v.channel, v.postId, { limit: 5 })}</details>`
        : "",
      jsonLdScript(p.jsonLd),
      `</article>`,
    ].join("\n")
  })
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Комментарии: ${escapeHtml(channel.name)}</title>
<style>
body{max-width:46rem;margin:0 auto;padding:1.5rem 1rem;font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;background:#fff}
.post{margin:0 0 2.5rem;padding-bottom:1rem;border-bottom:2px solid rgba(127,127,127,.3)}
.status{font-size:.85rem;opacity:.7}.err{color:#b91c1c}
header p{opacity:.75}
${COMMENTS_CSS}
</style></head><body>
<header><h1>${escapeHtml(channel.name)}: обсуждения постов</h1>
<p>Расширение comments (beta, локальный запуск). Блог: ${escapeHtml(channel.baseLink)}. Источник: ${escapeHtml(options.source)}.</p>
<p>Список ниже - режим view: list: отображаемые имена в выбранном виде и фото профиля (копия у сервиса), без username и id. Официальный виджет под спойлером (view: telegram_widget, по умолчанию) рисует сам Telegram: там полные имена и аватары, настройки имён и скрытия к нему не применяются.</p></header>
${sections.join("\n")}
</body></html>
`
}

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array): void {
  const contentType = typeof body === "string" ? `${type}; charset=utf-8` : type
  // A photo's name is the hash of its bytes, so it never changes; everything else is live.
  res.writeHead(status, { "content-type": contentType, "cache-control": typeof body !== "string" ? "public, max-age=31536000, immutable" : "no-store", "x-content-type-options": "nosniff" })
  res.end(body)
}

/** A slug from the URL path; broken percent-encoding (`%E0%A4`) is the client's error, not ours. */
class BadSlugError extends Error {}
function slugFromPath(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    throw new BadSlugError(`not a valid URL-encoded slug: ${raw}`)
  }
}

function errorStatus(e: unknown): { status: number; code: string; message: string } {
  if (e instanceof ExtensionOffError) return { status: 404, code: e.code, message: e.message }
  if (e instanceof BadSlugError) return { status: 400, code: "bad-slug", message: e.message }
  if (e instanceof SourceError) return { status: e.code === "upstream" ? 502 : 503, code: `source-${e.code}`, message: e.message }
  const message = e instanceof Error ? e.message : String(e)
  if (e instanceof SeoMeowError && e.status === 404) return { status: 404, code: "post-not-found", message }
  if (e instanceof SeoMeowError) return { status: 502, code: "blog-api", message }
  return { status: 500, code: "error", message }
}

/**
 * Routes:
 *   GET /health                -> {"ok":true,"enabled":...}
 *   GET /api/comments/<slug>   -> JSON: view, html, jsonLd
 *   GET /embed/<slug>          -> HTML fragment to put under the post
 *   GET /                      -> demo page with the latest posts
 * While the extension is off every route except /health answers 404 {"error":"extension-off"}.
 */
export async function handle(service: CommentsService, installation: Installation, url: URL): Promise<{ status: number; type: string; body: string; photo?: Uint8Array }> {
  const json = (status: number, data: unknown) => ({ status, type: "application/json", body: JSON.stringify(data, null, 2) })
  try {
    if (url.pathname === "/health") return json(200, { ok: true, enabled: installation.isEnabled(), source: service.source.name })
    const photo = /^\/avatars\/([^/]+)$/.exec(url.pathname)
    if (photo) {
      const stored = installation.isEnabled() ? service.avatars.get(photo[1]!) : undefined
      return stored ? { status: 200, type: stored.type, body: "", photo: stored.body } : json(404, { error: "not-found" })
    }
    const api = /^\/api\/comments\/([^/]+)$/.exec(url.pathname)
    const embed = /^\/embed\/([^/]+)$/.exec(url.pathname)
    // Off wins over a bad slug: while off every route but /health is the same 404.
    if ((api || embed) && !installation.isEnabled()) throw new ExtensionOffError()
    if (api) {
      const r = await service.forPost(slugFromPath(api[1]!))
      return json(200, { slug: r.slug, postId: r.postId, postUrl: r.postUrl, view: r.view, html: r.html, jsonLd: r.jsonLd })
    }
    if (embed) {
      const r = await service.forPost(slugFromPath(embed[1]!))
      return { status: 200, type: "text/html", body: `${r.html}\n${jsonLdScript(r.jsonLd)}\n` }
    }
    if (url.pathname === "/") {
      const count = Math.min(Math.max(Number(url.searchParams.get("posts") ?? 5) || 5, 1), 20)
      const { channel, posts } = await service.latest(count)
      return { status: 200, type: "text/html", body: demoPage(channel, posts, { widget: true, source: service.source.name }) }
    }
    return json(404, { error: "not-found" })
  } catch (e) {
    const { status, code, message } = errorStatus(e)
    return json(status, { error: code, message })
  }
}

export function startServer(service: CommentsService, installation: Installation, port: number, host = "127.0.0.1"): Promise<Server> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "GET") return send(res, 405, "application/json", JSON.stringify({ error: "method-not-allowed" }))
    void handle(service, installation, new URL(req.url ?? "/", `http://${host}:${port}`)).then((r) => send(res, r.status, r.type, r.photo ?? r.body))
  })
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)))
}
