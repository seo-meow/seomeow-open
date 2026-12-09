/**
 * demo/comments/index.html: one real post of the Alexandr_Palchikov blog with its real Telegram
 * discussion, as the comments extension puts it under the post. Everything comes from the saved copy
 * in extensions/comments/demo/ (loadDemo renders it with the service, offline): the list, the counts,
 * the JSON-LD. The official Telegram widget is shown as its code only: the page loads no external script.
 */
import type { HiddenReason, ShownComment } from "../../extensions/comments/src/types.js"
import type { loadDemo } from "../../extensions/comments/src/demo-site.js"
import { COMMENTS_CSS } from "../../extensions/comments/src/render.js"

import { connectButton, dateRu, esc, finalBlock, footerLine, icon, page, plural, sourcesBlock } from "./kit.js"

export type CommentsDemo = Awaited<ReturnType<typeof loadDemo>>

const COMMENTS: [string, string, string] = ["комментарий", "комментария", "комментариев"]
const REASON: Record<HiddenReason, string> = {
  too_short: "короче минимальной длины",
  invite_link: "ссылка-приглашение",
  too_many_links: "слишком много ссылок",
  repeated: "повтор",
  owner_hidden: "скрыт владельцем",
  parent_hidden: "ответ на скрытый комментарий",
  not_approved: "ждёт одобрения",
  limit: "сверх лимита на пост",
}

interface LdComment {
  text: string
  dateCreated: string
  author: { "@type": string; name: string }
  comment?: LdComment[]
}

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim()
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one
}

/** The JSON-LD as a search engine would list it: who wrote what, replies under what they answer. */
function ldTree(items: LdComment[], depth = 0): string {
  return `<ul class="ld${depth ? " sub" : ""}">${items
    .map(
      (c) =>
        `<li><span class="ld-type">Comment</span><span class="ld-who${c.author["@type"] === "Organization" ? " own" : ""}">${esc(c.author.name)}</span><span class="ld-text">${esc(clip(c.text, 90))}</span>${c.comment?.length ? ldTree(c.comment, depth + 1) : ""}</li>`,
    )
    .join("")}</ul>`
}

export function commentsCounts(d: CommentsDemo) {
  const shown: ShownComment[] = d.post.view.comments
  const author = shown.filter((c) => c.isAuthor).length
  const readers = new Set(shown.filter((c) => !c.isAuthor).map((c) => c.name)).size
  return { shown: shown.length, author, readers, more: d.post.view.more, hidden: d.post.view.hidden }
}

const CSS = `
.frame { padding: 0; overflow: hidden; }
.bar { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); font-size: var(--text-xs); color: var(--color-text-muted); }
.bar i { width: 10px; height: 10px; border-radius: 50%; background: var(--color-border-strong); flex: none; }
.bar span { margin-left: var(--space-2); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-full); padding: 2px var(--space-3); flex: 1; }
.post { padding: var(--space-5) var(--space-5) 0; }
.post h3 { font-size: var(--text-2xl); line-height: 1.2; letter-spacing: -0.02em; color: var(--color-heading); margin: 0 0 var(--space-1); }
.post .meta { font-size: var(--text-sm); color: var(--color-text-muted); margin-bottom: var(--space-3); }
.post .lead { position: relative; max-height: 7.5em; overflow: hidden; font-size: var(--text-sm); color: var(--color-text-secondary); }
.post .lead::after { content: ""; position: absolute; inset: auto 0 0 0; height: 3em; background: linear-gradient(transparent, var(--color-surface)); }
.post .lead p + p { margin-top: var(--space-2); }
.post details { margin-top: var(--space-2); }
.post details .full p + p { margin-top: var(--space-2); }
.post details .full { margin-top: var(--space-2); max-height: 360px; overflow: auto; }
.under { padding: 0 var(--space-5) var(--space-5); }
.under .hint { display: flex; align-items: center; gap: var(--space-2); margin: var(--space-5) 0 0; font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--color-link); text-transform: uppercase; letter-spacing: .04em; }
.under .hint::after { content: ""; flex: 1; height: 1px; background: var(--color-accent-soft); }
.frame .smc-discussion { --smc-text: var(--color-text); --smc-strong: var(--color-heading); --smc-muted: var(--color-text-muted); --smc-border: var(--color-border); --smc-card: var(--color-surface); --smc-pin-bg: var(--color-bg-subtle); --smc-chip: var(--color-surface-2); --smc-accent: var(--color-link); --smc-accent-hover: var(--color-cta-hover); --smc-avatar-bg: var(--color-accent-soft); --smc-avatar-fg: var(--color-link); margin: var(--space-3) 0 0; }
.ld-head { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: baseline; padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-lg) var(--radius-lg) 0 0; background: var(--color-surface-2); font-size: var(--text-sm); }
.ld-head b { color: var(--color-heading); }
.ld-head code { font-size: var(--text-xs); color: var(--color-text-muted); }
.ld-wrap { border: 1px solid var(--color-border); border-top: 0; border-radius: 0 0 var(--radius-lg) var(--radius-lg); padding: var(--space-3); }
ul.ld { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
ul.ld.sub { margin: var(--space-2) 0 0 var(--space-4); padding-left: var(--space-3); border-left: 2px solid var(--color-accent-soft); }
ul.ld li { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: var(--space-2); align-items: baseline; font-size: var(--text-sm); }
ul.ld li > ul { grid-column: 1 / -1; }
.ld-type { font-family: var(--font-mono); font-size: 11px; color: var(--color-text-muted); }
.ld-who { font-weight: var(--weight-semibold); color: var(--color-heading); white-space: nowrap; }
.ld-who.own { color: var(--color-primary-text); }
.ld-text { color: var(--color-text-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-3); }
.opt { border: 1px solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-4); }
.opt.on { border-color: var(--color-accent); box-shadow: 0 0 0 1px var(--color-accent); }
.opt h3 { font-size: var(--text-base); color: var(--color-heading); margin: 0 0 var(--space-1); }
.opt .tag { display: inline-block; font-size: var(--text-xs); color: var(--color-text-muted); margin-bottom: var(--space-3); }
.opt ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); font-size: var(--text-sm); }
@media (max-width: 639px) {
  .post { padding: var(--space-4) var(--space-4) 0; }
  .under { padding: 0 var(--space-4) var(--space-4); }
  .two { grid-template-columns: minmax(0, 1fr); }
  ul.ld li { grid-template-columns: auto minmax(0, 1fr); }
  ul.ld li .ld-type { display: none; }
}
`

export function renderCommentsDemo(d: CommentsDemo, jsonLdScript: (ld: unknown) => string): string {
  const p = d.post
  const n = commentsCounts(d)
  const host = d.channel.baseLink.replace(/^https?:\/\//, "")
  const read = dateRu(d.readAt)
  const ld = p.jsonLd as { commentCount?: number; comment?: LdComment[]; headline?: string }
  const path = p.postUrl.replace(/^https?:\/\//, "")
  const hiddenWhy = n.hidden.length
    ? n.hidden.map((h) => REASON[h.reason]).join(", ")
    : n.more
      ? "без текста: стикер, фото или голосовое"
      : ""

  const body = `<header>
<p class="kicker"><span class="pill">Пример</span><span>настоящий пост блога <a href="${esc(d.channel.baseLink)}">${esc(host)}</a> · снимок от ${read}</span></p>
<h1><em>${plural(n.shown, COMMENTS)} из Telegram</em> - под постом в блоге и в разметке для поиска.</h1>
<ul class="nums">
<li><b>${n.shown}</b><span>${plural(n.shown, COMMENTS).replace(/^\d+ /, "")} под постом на сайте</span></li>
<li><b>${n.author}</b><span>${n.author === 1 ? "ответ" : n.author < 5 ? "ответа" : "ответов"} автора - с пометкой «Автор»</span></li>
<li><b>${n.shown + n.more}</b><span>всего в Telegram${n.more ? `, ${n.more} ${n.hidden.length ? "отсеял фильтр" : "без текста"}` : ""}</span></li>
</ul>
<div class="cta">${connectButton("comments")}<a class="alt" href="#seo">Что получает поисковик ↓</a></div>
</header>

<section class="frame" aria-labelledby="h-post">
<div class="bar" aria-hidden="true"><i></i><i></i><i></i><span>${esc(path)}</span></div>
<div class="post">
<h3 id="h-post">${esc(d.title)}</h3>
<p class="meta">${dateRu(d.createdAt)} · ${esc(d.channel.name)}</p>
<div class="lead" aria-hidden="true">${d.body}</div>
<details><summary>Весь текст поста</summary><div class="full">${d.body}</div></details>
</div>
<div class="under">
<p class="hint">Ниже - что добавляет расширение</p>
${p.html}
</div>
</section>

<section id="seo" aria-labelledby="h-seo"><h2 id="h-seo">Поисковик получает все ${plural(ld.commentCount ?? n.shown, COMMENTS)} вместе с ответами</h2>
<div class="ld-head"><b>BlogPosting</b><span>${esc(ld.headline ?? d.title)}</span><code>commentCount: ${ld.commentCount ?? n.shown}</code></div>
<div class="ld-wrap">${ldTree(ld.comment ?? [])}</div>
<details><summary>Разметка целиком (JSON-LD)</summary><pre>${esc(JSON.stringify(p.jsonLd, null, 2))}</pre></details>
</section>

<section aria-labelledby="h-view"><h2 id="h-view">Нужен живой разговор, а не поиск - включи виджет Telegram</h2>
<div class="two">
<div class="opt on"><h3>Список в HTML</h3><span class="tag">на этой странице · view: list</span><ul>
<li class="yes">${icon.check}<span>Комментарии в коде страницы и в разметке schema.org</span></li>
<li class="yes">${icon.check}<span>Свои правила: имена, ссылки, длина, фильтр спама</span></li>
<li class="no">${icon.miss}<span>Ответить - в Telegram, по кнопке «Ответить»</span></li>
</ul></div>
<div class="opt"><h3>Виджет Telegram</h3><span class="tag">view: telegram_widget</span><ul>
<li class="yes">${icon.check}<span>Полные имена и аватары, как в Telegram</span></li>
<li class="yes">${icon.check}<span>Читатель отвечает прямо на сайте</span></li>
<li class="no">${icon.miss}<span>В HTML страницы комментариев нет, поисковик их не видит</span></li>
</ul></div>
</div>
<details><summary>Код виджета для этого поста</summary><p>Виджет рисует сам Telegram, его скрипт грузится с telegram.org, поэтому здесь он не запущен. Обсуждение целиком - <a href="${esc(p.view.discussionUrl)}">в Telegram</a>.</p><pre>${esc(d.widget)}</pre></details>
</section>

<details><summary>Как собран пример</summary><ul>
<li>Пост и обсуждение сняты ${read} из открытого API блога и публичной страницы обсуждения в Telegram, страница собрана из снимка без сети.</li>
<li>Комментаторы при снимке обезличены: «Читатель 1», «Читатель 2», без имён, фото и ссылок на профили. Ответы канала подписаны его именем.</li>
<li>Настройки этого примера: вид - список, фото - выключены, ссылки в тексте - ${d.settings.hide_links ? "убраны" : "оставлены с rel=nofollow"}, комментарии короче ${d.settings.min_length} знаков скрыты, фильтр спама включён.</li>
${n.more ? `<li>В Telegram ${plural(n.shown + n.more, COMMENTS)}, на странице ${n.shown}: ${n.more} - ${esc(hiddenWhy)}.</li>` : ""}
</ul></details>

${finalBlock("comments", "Обсуждение из Telegram под постами твоего блога")}

${sourcesBlock(
  [
    { name: "Открытый API блога", url: d.sources.post, what: "текст и дата поста" },
    { name: "Публичная страница обсуждения в Telegram", url: d.sources.discussion, what: "комментарии и ответы" },
  ],
  `Снимок от ${read}, не обновляется.`,
)}
${footerLine("comments", "Комментарии на сайте")}
${jsonLdScript(p.jsonLd)}`

  return page({ title: `${d.title} - пример расширения «Комментарии на сайте»`, css: COMMENTS_CSS + CSS, body })
}
