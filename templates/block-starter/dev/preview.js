/**
 * The dev preview page: a real public SeoMeow blog post (from the public API, rendered with the
 * blog look, no blog scripts) with your blocks in the slots, each in a sandboxed frame served from
 * a different origin. Marked noindex, with a "sandbox" bar that the blocks cannot cover.
 */
import { FRAME_ALLOW, FRAME_REFERRER_POLICY, FRAME_SANDBOX, MAX_BLOCKS_PER_SLOT, MAX_FRAMES_PER_PAGE, SLOTS, blockQuery, makeFrameNonce } from "../src/lib/frame-contract.js"
import { esc, plural, safeSrc } from "../src/lib/html.js"
import { renderContent } from "./content.js"

export const SLOT_NAMES = Object.keys(SLOTS)

/** What stands where when the URL says nothing: the three example blocks, three frames. */
export const DEFAULT_LAYOUT = Object.freeze({ "site-header": ["subscribe"], "post-bottom": ["related", "lead-form"], sidebar: [], "site-footer": [] })

const T = {
  ru: {
    bar: "Песочница разработчика. Это не сайт канала",
    channel: "Канал",
    open: "Открыть",
    post: "Пост",
    slots: "Блоки в слотах",
    theme: "Тема",
    auto: "Как в системе",
    light: "Светлая",
    dark: "Тёмная",
    lang: "Язык блоков",
    outline: "Показать слоты",
    live: "Горячая перезагрузка",
    connected: "подключено",
    offline: "офлайн-данные",
    leads: (n) => `Заявки в dev: ${n}`,
    subscribe: "Подписаться",
    login: "Войти",
    posts: "Посты",
    min: (n) => `${n} мин чтения`,
    prev: "Предыдущий пост",
    next: "Следующий пост",
    madeWith: "Блог сделан на SeoMeow",
    subs: (n) => `${n.toLocaleString("ru-RU")} ${plural(n, "подписчик", "подписчика", "подписчиков")}`,
    limit: `На странице больше ${MAX_FRAMES_PER_PAGE} фреймов: лишние убраны, на блоге будет так же.`,
    error: "Не удалось загрузить блог",
    retry: "Повторить",
    noPost: "У канала нет постов.",
    ai: "Попросить ИИ",
    aiLead: "Скопируй запрос и вставь в чат ИИ-ассистента:",
    aiWhere: "В StackBlitz: Open in bolt.new; в Cursor или Claude Code: просто открой папку, инструкции уже лежат.",
    copy: "Копировать",
    copied: "Скопировано",
    selected: "Выделено, нажми Ctrl+C",
    prompts: [
      'Сделай блок "Лучшие посты месяца" для боковой колонки (sidebar): до 5 постов канала за последние 30 дней со ссылками, добавь его в src/blocks/index.js.',
      'Добавь в форму заявки (src/blocks/lead-form.js) необязательное поле "Телефон" с проверкой формата и сохрани его в dev вместе с остальными полями.',
      'Сделай блок с кнопкой "Написать автору" в Telegram для подвала (site-footer): ссылка на канал из api.channel(), открывается в новой вкладке.',
    ],
  },
  en: {
    bar: "Developer sandbox. This is not the channel's site",
    channel: "Channel",
    open: "Open",
    post: "Post",
    slots: "Blocks in slots",
    theme: "Theme",
    auto: "System",
    light: "Light",
    dark: "Dark",
    lang: "Block language",
    outline: "Show slots",
    live: "Hot reload",
    connected: "connected",
    offline: "offline data",
    leads: (n) => `Dev leads: ${n}`,
    subscribe: "Subscribe",
    login: "Log in",
    posts: "Posts",
    min: (n) => `${n} min read`,
    prev: "Previous post",
    next: "Next post",
    madeWith: "Blog made with SeoMeow",
    subs: (n) => `${n.toLocaleString("en-US")} subscribers`,
    limit: `More than ${MAX_FRAMES_PER_PAGE} frames on the page: the extra ones are dropped, as on the blog.`,
    error: "Could not load the blog",
    retry: "Try again",
    noPost: "The channel has no posts.",
    ai: "Ask AI",
    aiLead: "Copy a request and paste it into your AI assistant:",
    aiWhere: "In StackBlitz: Open in bolt.new; in Cursor or Claude Code: just open the folder, the instructions are already there.",
    copy: "Copy",
    copied: "Copied",
    selected: "Selected, press Ctrl+C",
    prompts: [
      'Make a "Best posts of the month" block for the sidebar slot: up to 5 channel posts from the last 30 days with links, and add it to src/blocks/index.js.',
      'Add an optional "Phone" field with a format check to the lead form (src/blocks/lead-form.js) and keep it in dev together with the other fields.',
      'Make a block with a "Message the author" Telegram button for the site-footer slot: the channel link from api.channel(), opens in a new tab.',
    ],
  },
}

/** Reads the layout from the query: ?site-header=subscribe&post-bottom=related,lead-form&layout=1. */
export function parseLayout(params, blocks) {
  const explicit = params.has("layout") || SLOT_NAMES.some((s) => params.has(s))
  const layout = {}
  const warnings = []
  let frames = 0
  for (const slot of SLOT_NAMES) {
    const wanted = explicit ? params.getAll(slot).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean) : [...DEFAULT_LAYOUT[slot]]
    const ids = [...new Set(wanted)].filter((id) => blocks.some((b) => b.id === id && b.slots.includes(slot))).slice(0, MAX_BLOCKS_PER_SLOT)
    const room = Math.max(0, MAX_FRAMES_PER_PAGE - frames)
    if (ids.length > room) warnings.push("limit")
    layout[slot] = ids.slice(0, room)
    frames += layout[slot].length
  }
  return { layout, warnings: [...new Set(warnings)] }
}

function formatDate(iso, lang) {
  try {
    return new Date(iso).toLocaleDateString(lang === "en" ? "en-US" : "ru-RU", { day: "numeric", month: "long", year: "numeric" })
  } catch {
    return ""
  }
}

function frame({ block, slot, channel, post, lang, theme, nonce }) {
  const frameNonce = (nonce ?? makeFrameNonce)()
  const path = `/block/${encodeURIComponent(block.id)}?${blockQuery({ channel, post, slot, lang, theme, nonce: frameNonce })}`
  const title = block.title?.[lang] ?? block.id
  // No src here: dev/host.js loads the block, from the block origin (another port) or, in
  // single-origin mode, from /__blocks/ of this server into srcdoc. Same sandbox in both modes.
  return `<div class="slot-frame">
  <span class="slot-tag">${esc(slot)} · ${esc(block.id)}</span>
  <iframe data-block-path="${esc(path)}" data-slot="${esc(slot)}" data-min-height="${Number(block.minHeight) || 0}" data-frame-nonce="${esc(frameNonce)}" title="${esc(title)}" sandbox="${FRAME_SANDBOX}" allow="${FRAME_ALLOW}" referrerpolicy="${FRAME_REFERRER_POLICY}" loading="lazy"></iframe>
</div>`
}

/** "Ask AI": three ready requests to copy, and where the AI already knows the block contract. */
function askAi(t) {
  const items = t.prompts
    .map((p, i) => `<li class="ai-item"><textarea class="ai-text" id="ai-${i}" rows="4" readonly>${esc(p)}</textarea><button type="button" class="btn-mini ai-copy" data-copy="ai-${i}" data-done="${esc(t.copied)}" data-selected="${esc(t.selected)}">${esc(t.copy)}</button></li>`)
    .join("")
  return `<details class="ai"><summary class="ai-btn">${esc(t.ai)}</summary><div class="ai-panel"><p class="ai-lead">${esc(t.aiLead)}</p><ol class="ai-list">${items}</ol><p class="ai-where">${esc(t.aiWhere)}</p></div></details>`
}

function slotHtml(slot, ctx) {
  const ids = ctx.layout[slot] ?? []
  if (!ids.length) return `<div class="slot slot-empty" data-slot="${esc(slot)}"><span class="slot-name">${esc(slot)}</span></div>`
  const frames = ids.map((id) => frame({ ...ctx, slot, block: ctx.blocks.find((b) => b.id === id) })).join("")
  return `<div class="slot" data-slot="${esc(slot)}"><span class="slot-name">${esc(slot)}</span>${frames}</div>`
}

function controls(ctx, t) {
  const postOptions = ctx.posts
    .map((p) => `<option value="${esc(p.slug)}"${p.slug === ctx.postSlug ? " selected" : ""}>${esc((p.title || p.slug).slice(0, 70))}</option>`)
    .join("")
  const slotBoxes = SLOT_NAMES.map((slot) => {
    const boxes = ctx.blocks
      .filter((b) => b.slots.includes(slot))
      .map((b) => `<label class="chk"><input type="checkbox" name="${esc(slot)}" value="${esc(b.id)}"${(ctx.layout[slot] ?? []).includes(b.id) ? " checked" : ""}> ${esc(b.id)}</label>`)
      .join("")
    return `<div class="slot-pick"><span class="slot-pick-name">${esc(slot)}</span>${boxes}</div>`
  }).join("")
  const opt = (value, label, current) => `<option value="${value}"${current === value ? " selected" : ""}>${esc(label)}</option>`
  return `<form class="devbar-form" method="get" action="/" data-autosubmit>
  <input type="hidden" name="layout" value="1">
  <label class="fld">${t.channel}<span class="fld-row"><input name="channel" value="${esc(ctx.channelInput)}" autocomplete="off" spellcheck="false" placeholder="Alexandr_Palchikov"><button type="submit" class="btn-mini">${t.open}</button></span></label>
  ${ctx.posts.length ? `<label class="fld">${t.post}<select name="post">${postOptions}</select></label>` : ""}
  <details class="fld-slots"><summary>${t.slots}</summary>${slotBoxes}</details>
  <label class="fld">${t.theme}<select name="theme">${opt("", t.auto, ctx.theme ?? "")}${opt("light", t.light, ctx.theme)}${opt("dark", t.dark, ctx.theme)}</select></label>
  <label class="fld">${t.lang}<select name="lang">${opt("ru", "RU", ctx.lang)}${opt("en", "EN", ctx.lang)}</select></label>
  <label class="chk"><input type="checkbox" name="outline" value="1"${ctx.outline ? " checked" : ""}> ${t.outline}</label>
</form>`
}

/**
 * @param {{ channel: any, channelInput: string, origin: string, posts: any[], post: any, postSlug: string | null,
 *   layout: Record<string, string[]>, blocks: any[], theme?: string | null, lang: "ru" | "en", outline: boolean,
 *   fixtures: boolean, warnings: string[], error?: string | null, leads?: number | null, hostPort: number, blockPort: number,
 *   singleOrigin?: boolean, nonce?: () => string }} ctx
 * `nonce` makes the per-frame nonces (the server records them for the page CSP in single-origin mode).
 */
export function renderPreview(ctx) {
  const t = T[ctx.lang] ?? T.ru
  const ch = ctx.channel
  const post = ctx.post
  const themeAttr = ctx.theme === "dark" || ctx.theme === "light" ? ` data-theme="${ctx.theme}"` : ""
  const frameCtx = { ...ctx, channel: ctx.channelInput, post: ctx.postSlug }
  const avatar = ch?.image ? safeSrc(new URL(ch.image, `${ctx.origin}/`).toString()) : ""
  const status = `<span class="live" data-live><span class="dot" aria-hidden="true"></span>${t.live}: <span data-live-state>${t.connected}</span></span>${ctx.fixtures ? `<span class="pill">${t.offline}</span>` : ""}${ctx.leads !== null && ctx.leads !== undefined ? `<a class="pill" href="/__dev/leads" target="_blank" rel="noopener">${t.leads(ctx.leads)}</a>` : ""}`
  const warn = ctx.warnings.includes("limit") ? `<p class="devbar-warn" role="status">${t.limit}</p>` : ""

  const article = post
    ? `<article class="post">
  <h1>${esc(post.title || "")}</h1>
  <p class="meta"><time datetime="${esc(post.createdAt)}">${esc(formatDate(post.createdAt, ctx.lang))}</time> · ${esc(t.min(Number(post.readTime) || 1))}${(post.tags ?? []).map((tg) => ` <span class="tag">${esc(tg.displayName)}</span>`).join("")}</p>
  ${renderContent(post.content, ctx.origin)}
  ${slotHtml("post-bottom", frameCtx)}
  <nav class="pager">
    ${post.prevPost ? `<a href="?${esc(new URLSearchParams({ ...ctx.query, post: post.prevPost.slug }).toString())}"><span class="muted">${t.prev}</span>${esc(post.prevPost.title || post.prevPost.slug)}</a>` : "<span></span>"}
    ${post.nextPost ? `<a class="next" href="?${esc(new URLSearchParams({ ...ctx.query, post: post.nextPost.slug }).toString())}"><span class="muted">${t.next}</span>${esc(post.nextPost.title || post.nextPost.slug)}</a>` : ""}
  </nav>
</article>`
    : `<article class="post"><p class="muted">${ctx.error ? `${t.error}: ${esc(ctx.error)} <a class="retry" href="${esc(ctx.retryHref || "/")}">${t.retry}</a>` : t.noPost}</p></article>`

  return `<!doctype html>
<html lang="${ctx.lang}"${themeAttr} data-host-port="${ctx.hostPort}" data-block-port="${ctx.blockPort}" data-single-origin="${ctx.singleOrigin ? "1" : ""}" class="${ctx.outline ? "outline" : ""}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(t.bar.split(".")[0])}: ${esc(ch?.name ?? ctx.channelInput)}</title>
<link rel="stylesheet" href="/__dev/preview.css">
<script type="module" src="/__dev/host.js"></script>
</head>
<body>
<div class="devbar" role="region" aria-label="${esc(t.bar)}">
  <div class="devbar-top"><strong class="devbar-title">${t.bar}</strong><span class="devbar-status">${status}${askAi(t)}</span></div>
  ${controls({ ...ctx, theme: ctx.theme }, t)}
  ${warn}
</div>
<header class="blog-header">
  <div class="wrap header-row">
    <a class="brand" href="${esc(ctx.origin)}" target="_blank" rel="noopener">${avatar ? `<img src="${esc(avatar)}" alt="" width="40" height="40">` : ""}<span>${esc(ch?.name ?? ctx.channelInput)}</span></a>
    <nav class="header-nav"><span>${t.posts}</span></nav>
    <span class="header-actions"><span class="btn-login" aria-disabled="true">${t.login}</span><a class="btn-cta" href="${esc(ch?.tgLink ?? "#")}" target="_blank" rel="noopener">${t.subscribe}</a></span>
  </div>
</header>
<div class="wrap">${slotHtml("site-header", frameCtx)}</div>
<main class="wrap layout">
  ${article}
  <aside class="side">
    ${ch ? `<div class="side-card"><p class="side-name">${esc(ch.name)}</p><p class="muted">${esc(t.subs(Number(ch.subscribers) || 0))}</p>${ch.description ? `<p class="side-desc">${esc(ch.description)}</p>` : ""}</div>` : ""}
    ${slotHtml("sidebar", frameCtx)}
  </aside>
</main>
<footer class="blog-footer">
  <div class="wrap">${slotHtml("site-footer", frameCtx)}<p class="muted">${esc(ch?.name ?? "")} · ${t.madeWith}</p></div>
</footer>
</body>
</html>`
}
