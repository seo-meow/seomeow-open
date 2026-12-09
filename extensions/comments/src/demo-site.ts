/**
 * The demo page the catalog links to ("See an example"): one post of a real blog with its real
 * Telegram discussion, shown both ways the extension offers.
 *
 *   1. the list in the page HTML (`view: list`), rendered by this service from a saved copy of the
 *      discussion, with the schema.org BlogPosting + Comment markup a search engine reads;
 *   2. the official Telegram widget (`view: telegram_widget`) for the same post, drawn live by Telegram.
 *
 * The saved copy is in `demo/<channel>/` (the blog's public API answers and the discussion widget
 * page), so the site builds with no network. Commenters are other people: the copy keeps only
 * "Читатель 1", "Читатель 2"..., no names, profile links, photos, letter avatars or Telegram ids.
 *
 *   npx tsx --conditions=source src/demo-site.ts snapshot   read the post and its discussion again
 *   npx tsx --conditions=source src/demo-site.ts build out  write out/index.html offline
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { parseDiscussionHtml } from "./parse.js"
import { COMMENTS_CSS, escapeHtml, jsonLdScript, renderTelegramWidget } from "./render.js"
import { CommentsService } from "./service.js"
import { discussionEmbedUrl, fixtureBlogFetch, fixtureSource } from "./sources.js"
import { Installation, memoryStore } from "./state.js"

/** The post shown: Alexandr Palchikov's channel, post 172 "Другая игра", 7 comments with replies. */
export const DEMO = { blog: "https://alexandr-palchikov.seomeow.com", channel: "Alexandr_Palchikov", slug: "172-drugaya-igra", postId: 172 }
// A path, not `new URL(.., import.meta.url)`: under happy-dom (site tests) that URL resolves wrong.
export const DEMO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "demo", DEMO.channel.toLowerCase())

/**
 * Takes other people out of a saved discussion page: every reader becomes "Читатель 1", "Читатель 2"...
 * in order of first appearance (the same person keeps one number), profile links and peer ids go,
 * photos and the letter avatars Telegram draws from initials go, scripts and styles go. The
 * channel's own replies keep its name. The repository is public: no commenter's name stays.
 * What is left still parses as the widget page (the parser's tests pin its structure).
 */
export function anonymizeDiscussion(html: string, channelTitle: string, channel: string = DEMO.channel): string {
  const own = new RegExp(`^${channel}$`, "i")
  const readers = new Map<string, string>()
  const shortName = (raw: string) => {
    const name = raw.trim()
    // The channel and its discussion group ("Сomments area | Aleksandr Palchikov") keep their names.
    if (!name || name.includes(channelTitle)) return name
    if (/^Читатель \d+$/.test(name)) return name
    if (!readers.has(name)) readers.set(name, `Читатель ${readers.size + 1}`)
    return readers.get(name)!
  }
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/(<span dir="auto" class="name[^"]*">)([^<]*)(<\/span>)/g, (_m, a: string, n: string, b: string) => a + escapeHtml(shortName(n)) + b)
    .replace(/(class="tgme_widget_message_author_name"[^>]*>)([^<]*)(<)/g, (_m, a: string, n: string, b: string) => a + escapeHtml(shortName(n)) + b)
    // A link to a reader's profile (t.me/<username>, no path) goes; the channel's own links stay.
    .replace(/\shref="https:\/\/t\.me\/([A-Za-z0-9_]+)"/g, (m, user: string) => (own.test(user) ? m : ""))
    .replace(/<a class="tgme_widget_message_user_photo[^"]*"[^>]*>[\s\S]*?<\/a>/g, "")
    .replace(/<img\b[^>]*telesco\.pe[^>]*>/gi, "")
    // Letter avatars: Telegram draws the initials into an inline SVG and a data-content attribute.
    .replace(/<img\b[^>]*src="data:image[^"]*"[^>]*>/gi, "")
    .replace(/(<i class="tgme_widget_message_user_photo[^"]*")\s+data-content="[^"]*"/g, "$1")
    .replace(/\sdata-peer(?:-hash)?="[^"]*"/g, "")
    .replace(/style="background-image:url\('[^']*telesco\.pe[^']*'\)"/g, "")
}

/** Emoji as escapes, so the saved copy passes the repository's no-emoji check and reads back the same. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u{FE0F}\u{20E3}\u{200D}]/gu
const htmlEscapes = (s: string) => s.replace(EMOJI, (c) => `&#x${c.codePointAt(0)!.toString(16)};`)
const jsonEscapes = (s: string) => s.replace(EMOJI, (c) => [...c].map((ch) => Array.from({ length: ch.length }, (_, i) => `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`).join("")).join(""))

/** Reads the post and its discussion again into `demo/<channel>/` (network; run by hand, then commit). */
export async function snapshotDemo(dir: string = DEMO_DIR): Promise<string[]> {
  mkdirSync(dir, { recursive: true })
  const get = async (url: string, accept: string) => {
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(url, { headers: { accept, "user-agent": "seomeow-ext-comments/0.2 (+https://seomeow.com)" }, signal: AbortSignal.timeout(40_000) })
        if (!res.ok) throw new Error(`${url} answered ${res.status}`)
        return await res.text()
      } catch (e) {
        if (i >= 5) throw e
        await new Promise((r) => setTimeout(r, 3000))
      }
    }
  }
  const channel = JSON.parse(await get(`${DEMO.blog}/api/v1/channel`, "application/json")) as { name: string }
  const post = await get(`${DEMO.blog}/api/v1/posts/${DEMO.slug}`, "application/json")
  // Telegram sometimes answers with empty names (seen on 2026-12-01 and 2026-12-08): ask again.
  let html = ""
  for (let i = 0; i < 5; i++) {
    html = await get(discussionEmbedUrl(DEMO.channel, DEMO.postId, 100), "text/html")
    const thread = parseDiscussionHtml(html, { channel: DEMO.channel, postId: DEMO.postId, channelTitle: channel.name })
    if (thread.comments.length && thread.comments.every((c) => c.authorName)) break
    if (i === 4) throw new Error("t.me keeps answering with empty commenter names; try again later")
    await new Promise((r) => setTimeout(r, 2000))
  }
  writeFileSync(join(dir, "snapshot.json"), `${JSON.stringify({ read_at: new Date().toISOString(), post: `${DEMO.blog}/post/${DEMO.slug}` }, null, 2)}\n`)
  writeFileSync(join(dir, "api-channel.json"), `${JSON.stringify(channel, null, 2)}\n`)
  writeFileSync(join(dir, `api-post-${DEMO.postId}.json`), `${jsonEscapes(JSON.stringify(JSON.parse(post), null, 2))}\n`)
  writeFileSync(join(dir, `${DEMO.channel}_${DEMO.postId}.html`), htmlEscapes(anonymizeDiscussion(html, channel.name)))
  return ["snapshot.json", "api-channel.json", `api-post-${DEMO.postId}.json`, `${DEMO.channel}_${DEMO.postId}.html`]
}

type Node = { type?: string; text?: string; url?: string; content?: Node[] }

/** The post's text as paragraphs (bold and italics kept), from the blog API's content tree. */
function postBody(content: Node[] | undefined): string {
  const inline = (n: Node): string => {
    const inner = (n.content ?? []).map(inline).join("")
    if (n.type === "Text") return escapeHtml(n.text ?? "").replace(/\n/g, "<br>")
    if (n.type === "Bold") return `<strong>${inner}</strong>`
    if (n.type === "Italic") return `<em>${inner}</em>`
    return inner
  }
  return (content ?? [])
    .filter((n) => n.type !== "Image")
    .map((n) => `<p>${inline(n)}</p>`)
    .filter((p) => p !== "<p></p>")
    .join("\n")
}

const fmtDate = (iso: string, timeZone = "Europe/Moscow") => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone }).replace(/ г\.$/, "")

/** The saved copy read back: the post with its discussion as the service renders it, offline. */
export async function loadDemo(dir: string = DEMO_DIR) {
  const installation = new Installation(memoryStore())
  installation.enable()
  installation.set("view", "list")
  // Photos of other people never reach the demo, and the copy has none.
  installation.set("show_avatars", "false")
  // The copy already holds "Читатель N" only, so the full name setting shows exactly that.
  installation.set("show_names", "full")
  const service = new CommentsService({ blog: DEMO.blog, installation, fetch: fixtureBlogFetch(dir, DEMO.blog), source: fixtureSource(dir), publicUrl: "." })
  const p = await service.forPost(DEMO.slug)
  const api = JSON.parse(readFileSync(join(dir, `api-post-${DEMO.postId}.json`), "utf8")) as { title: string; createdAt: string; content?: { content?: Node[] } }
  const channel = JSON.parse(readFileSync(join(dir, "api-channel.json"), "utf8")) as { name: string; baseLink: string }
  const { read_at } = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8")) as { read_at: string }
  return {
    post: p,
    title: api.title,
    createdAt: api.createdAt,
    /** The post's text as HTML paragraphs (no images). */
    body: postBody(api.content?.content),
    channel,
    readAt: read_at,
    settings: installation.settings(),
    /** The official widget's code for this post (shown as code: the demo loads no external script). */
    widget: renderTelegramWidget(DEMO.channel, DEMO.postId, { limit: 10 }),
    sources: { post: `${DEMO.blog}/api/v1/posts/${DEMO.slug}`, discussion: discussionEmbedUrl(DEMO.channel, DEMO.postId, 100) },
  }
}

/** A plain page from the saved copy (the service's own check; the marketplace renders site/demo-pages/comments.ts). */
export async function buildDemoSite(outDir: string, dir: string = DEMO_DIR): Promise<string> {
  const { post: p, title, createdAt, body, channel, readAt: read_at, widget } = await loadDemo(dir)
  const api = { title, createdAt }
  const jsonLd = JSON.stringify(p.jsonLd, null, 2)
  const excerpt = jsonLd.split("\n").slice(0, 34).join("\n") + (jsonLd.split("\n").length > 34 ? "\n  ..." : "")
  const page = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(api.title)} - пример расширения «Комментарии на сайте»</title>
<meta name="robots" content="noindex">
<script>if(matchMedia("(prefers-color-scheme: dark)").matches)document.documentElement.classList.add("dark")</script>
<style>
:root{--bg:#f9fafb;--card:#fff;--fg:#111827;--muted:#6b7280;--line:#e5e7eb;--accent:#4338ca;--code:#f3f4f6}
.dark{--bg:#0b0b0c;--card:#161618;--fg:#f3f4f6;--muted:#9ca3af;--line:#2a2a2e;--accent:#818cf8;--code:#1f1f23;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.top{display:flex;align-items:center;gap:12px;max-width:760px;margin:0 auto;padding:16px 20px;border-bottom:1px solid var(--line)}
.top b{font-weight:600}.top a{margin-left:auto;color:var(--muted);font-size:14px;text-decoration:none}
main{max-width:760px;margin:0 auto;padding:24px 20px 64px}
.demo-note{font-size:14px;color:var(--muted);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:0 0 24px}
h1{font-size:32px;line-height:1.2;margin:0 0 8px;letter-spacing:-.01em}
.meta{color:var(--muted);font-size:14px;margin:0 0 20px}
article p{margin:0 0 14px}
.variant{margin:40px 0 0;padding-top:24px;border-top:1px solid var(--line)}
.variant h2{font-size:22px;margin:0 0 4px}
.variant .why{color:var(--muted);font-size:15px;margin:0 0 16px}
.variant .tag{display:inline-block;font-size:12px;font-weight:600;color:var(--accent);border:1px solid var(--accent);border-radius:999px;padding:1px 10px;margin:0 0 10px}
pre{background:var(--code);border:1px solid var(--line);border-radius:12px;padding:14px 16px;overflow:auto;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;max-height:520px}
.widget{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px;min-height:120px;max-height:640px;overflow:auto}
${COMMENTS_CSS}
</style></head><body>
<header class="top"><b>${escapeHtml(channel.name)}</b><a href="${escapeHtml(p.postUrl)}">Пост в блоге</a></header>
<main>
<p class="demo-note">Пример расширения «Комментарии на сайте» на настоящем посте блога ${escapeHtml(channel.baseLink.replace(/^https?:\/\//, ""))}: обсуждение из группы канала в Telegram, снято ${fmtDate(read_at, "UTC")}. Комментаторы обезличены: «Читатель 1», «Читатель 2», без фото и ссылок на профили.</p>
<article>
<h1>${escapeHtml(api.title)}</h1>
<p class="meta">${fmtDate(api.createdAt)} · ${escapeHtml(channel.name)}</p>
${body}
</article>

<section class="variant" id="list">
<span class="tag">view: list</span>
<h2>Список в HTML страницы</h2>
<p class="why">Комментарии в самой странице, с разметкой schema.org Comment внутри BlogPosting: их видят поисковики и ИИ-ассистенты, работают настройки имён, ссылок и модерации. Выбирать, когда обсуждение должно работать на поиск.</p>
${p.html}
</section>

<section class="variant" id="widget">
<span class="tag">view: telegram_widget</span>
<h2>Официальный виджет Telegram</h2>
<p class="why">Тот же пост через telegram-widget.js: Telegram рисует обсуждение в iframe, с полными именами и аватарами, читатель может ответить прямо здесь. В HTML страницы комментариев нет, поисковик их не видит. Выбирать, когда важнее живой разговор, чем поиск.</p>
<div class="widget" id="tg-widget">${widget}</div>
</section>

<section class="variant" id="jsonld">
<h2>Что видит поисковик</h2>
<p class="why">Выдержка из разметки JSON-LD, которую режим «Список» кладёт в страницу (${p.view.comments.length} ${p.view.comments.length === 1 ? "комментарий" : p.view.comments.length < 5 ? "комментария" : "комментариев"}, ответы вложены в комментарий, на который отвечают).</p>
<pre>${escapeHtml(excerpt)}</pre>
</section>
</main>
<script>if(document.documentElement.classList.contains("dark")){var w=document.querySelector("#tg-widget script");if(w){var s=document.createElement("script");for(var i=0;i<w.attributes.length;i++)s.setAttribute(w.attributes[i].name,w.attributes[i].value);s.setAttribute("data-dark","1");w.replaceWith(s)}}</script>
${jsonLdScript(p.jsonLd)}
</body></html>
`
  mkdirSync(outDir, { recursive: true })
  const file = join(outDir, "index.html")
  writeFileSync(file, page)
  return file
}


if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, out] = process.argv.slice(2)
  if (command === "snapshot") console.log(`saved: ${(await snapshotDemo()).join(", ")} in ${DEMO_DIR}`)
  else if (command === "build") console.log(`written: ${await buildDemoSite(resolve(out ?? "out/demo"))}`)
  else console.log("usage: demo-site.ts snapshot | build <out>")
}
