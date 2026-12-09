import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { fixture } from "./cli.js"
import { esc, format, PLATFORMS, PLATFORM_IDS, VARIANTS, type Platform, type Variant } from "./format.js"
import { NATIVE } from "./service.js"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..")
const DEMO = join(ROOT, "extensions/crosspost/demo")
const LOGOS = join(ROOT, "site/assets/logos")
/** Hero order: the five that publish themselves first, then the six with ready text. */
export const ORDER: Platform[] = ["bluesky", "mastodon", "threads", "linkedin", "facebook", "vk", "max", "dzen", "ok", "x", "instagram"]
/** Brand colours from the kits listed in site/assets/logos/README.md; null = the logo file has its own colours, "currentColor" = black mark. */
const BRAND: Record<Platform, string> = { bluesky: "#1185FE", mastodon: "#6364FF", threads: "currentColor", linkedin: "#0A66C2", facebook: "#0866FF", vk: "#0077FF", max: "#8419FF", dzen: "#202022", ok: "#EE8208", x: "currentColor", instagram: "#FF0069" }
const OWN_COLOURS: Platform[] = ["max", "dzen", "linkedin"]
const SIMPLE: Partial<Record<Platform, string>> = { bluesky: "bluesky", mastodon: "mastodon", threads: "threads", facebook: "facebook", vk: "vk", x: "x", instagram: "instagram", ok: "odnoklassniki" }

interface Saved { channel: { name: string; handle: string }; image: { file: string; width: number; height: number } }
const saved = (): Saved => JSON.parse(readFileSync(join(DEMO, "post.json"), "utf8")) as Saved

/** Inline sprite from the logo files; nothing is fetched when the page opens. */
export function logoSprite(): string {
  const symbols = ORDER.map(p => {
    const raw = readFileSync(join(LOGOS, `${SIMPLE[p] ?? p}.svg`), "utf8")
    const viewBox = /viewBox="([^"]+)"/.exec(raw)![1]
    const inner = raw.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<title>[\s\S]*?<\/title>/, "")
    const body = OWN_COLOURS.includes(p) ? inner : `<g fill="${BRAND[p]}">${inner}</g>`
    return `<symbol id="logo-${p}" viewBox="${viewBox}">${body}</symbol>`
  })
  return `<svg class="sprite" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">${symbols.join("")}</svg>`
}
const logo = (p: Platform, cls = "logo"): string => `<svg class="${cls}" role="img" aria-label="${esc(PLATFORMS[p].name)}"><use href="#logo-${p}"/></svg>`
const unit = (p: Platform): string => p === "bluesky" ? "графем" : p === "x" ? "взвешенных знаков" : "знаков"
const ring = (n: number, limit: number): string => {
  const ratio = Math.min(n / limit, 1)
  const left = limit - n
  return `<span class="ring${left < 0 ? " over" : ""}" role="img" aria-label="${n} из ${limit}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle class="fill" cx="12" cy="12" r="9" pathLength="100" stroke-dasharray="${(ratio * 100).toFixed(1)} 100"/></svg><span class="left">${left < limit * 0.15 ? left : ""}</span></span>`
}
const variantLabel = (p: Platform, v: Variant): string => v === "full" ? (PLATFORMS[p].thread ? "Тредом" : "Полностью") : v === "teaser" ? "Анонс + ссылка" : "Коротко"

export function demoHtml(): string {
  const post = fixture()
  const { channel, image } = saved()
  const date = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(post.createdAt))
  const paragraphs = post.text.split(/\n\s*\n/)
  const lead = (paragraphs[0]?.trim() === post.title.trim() ? paragraphs.slice(1) : paragraphs).join("\n\n")
  const auto = ORDER.filter(p => PLATFORMS[p].auto)
  const photo = (p: Platform) => `<figure class="media"><img src="${esc(image.file)}" alt="${esc(post.images[0]?.alt ?? "Фото из поста")}" width="${image.width}" height="${image.height}" loading="lazy"></figure>`
  const data: Record<string, unknown> = {}

  const postItem = (p: Platform, text: string, n: number, first: boolean, extra = false) => `<li class="post"${extra ? " data-extra hidden" : ""}><span class="avatar" aria-hidden="true">${esc(channel.name[0]!)}</span><div class="post-body"><div class="who"><b>${esc(channel.name)}</b><span>@${esc(channel.handle)} · только что</span></div><div class="txt">${esc(text)}</div>${first && post.images.length ? photo(p) : ""}<div class="files" data-files></div><div class="post-foot">${ring(n, PLATFORMS[p].limit)}</div></div></li>`

  const panel = (p: Platform, index: number) => {
    const meta = PLATFORMS[p]
    const plans = Object.fromEntries(VARIANTS.map(v => [v, format(post, p, { variant: v })])) as Record<Variant, ReturnType<typeof format>>
    data[p] = { name: meta.name, limit: meta.limit, auto: meta.auto, thread: meta.thread, images: meta.images, files: meta.files, native: NATIVE[p] ? { ...NATIVE[p], max: Number.isFinite(NATIVE[p]!.max) ? NATIVE[p]!.max : null } : null, photos: post.images.slice(0, meta.images).length, variants: Object.fromEntries(VARIANTS.map(v => [v, plans[v].parts])) }
    const variantBlock = (v: Variant) => {
      const { parts, counts } = plans[v]
      const open = 3
      return `<div class="variant" data-variant="${v}"${v === "full" ? "" : " hidden"}><ol class="thread${parts.length > 1 ? " is-thread" : ""}" aria-label="${parts.length > 1 ? `Тред из ${parts.length} постов` : "Пост"}">${parts.map((t, i) => postItem(p, t, counts[i]!, i === 0, i >= open)).join("")}</ol>${parts.length > open ? `<button type="button" class="more" data-more aria-expanded="false">ещё ${parts.length - open} ${parts.length - open === 1 ? "пост" : parts.length - open < 5 ? "поста" : "постов"} в треде</button>` : ""}</div>`
    }
    const status = meta.auto ? `<span class="chip ok">${check}Опубликует сам</span>` : `<span class="chip paste">${clip}Текст готов - вставь</span>`
    return `<article class="stage" role="tabpanel" id="preview-${p}" aria-labelledby="tab-${p}" data-platform-panel="${p}" style="--brand:${BRAND[p] === "currentColor" ? "var(--color-heading)" : BRAND[p]}"${index ? " hidden" : ""}>
<div class="device"><div class="app-bar">${logo(p, "logo app-logo")}<b>${esc(meta.name)}</b>${status}</div>${VARIANTS.map(variantBlock).join("")}</div>
<div class="controls">
<fieldset class="seg"><legend>Формат</legend>${VARIANTS.map((v, i) => `<label><input type="radio" name="variant-${p}" value="${v}"${i ? "" : " checked"}><span>${variantLabel(p, v)}</span></label>`).join("")}</fieldset>
<fieldset class="when"><legend>${meta.auto ? "Когда" : "Напомнить"}</legend><div class="when-row"><select aria-label="Время публикации" data-when><option value="now">Сразу</option><option value="delay">Через</option><option value="date">В дату и время</option></select><span class="when-delay" hidden><input type="number" min="1" max="99999" value="30" inputmode="numeric" aria-label="Задержка"><select aria-label="Единица"><option value="m">мин</option><option value="h">ч</option><option value="d">дн</option></select></span><span class="when-date" hidden><input type="datetime-local" aria-label="Дата и время"><span class="tz"></span></span></div><output class="when-out" data-when-out>${meta.auto ? "Выйдет сразу" : "Напоминание: сразу"}</output></fieldset>
<div class="attach"><span class="chip">${post.images.length ? `${Math.min(post.images.length, meta.images)} фото` : "без фото"} · до ${meta.images}</span><label class="button ghost"><input type="file" multiple data-file class="visually-hidden">Прикрепить файл</label></div>
<div class="actions"><button type="button" data-edit>Править</button><button type="button" data-reset hidden>Сбросить к авто</button>${meta.auto ? "" : `<button type="button" class="primary" data-copy>Скопировать</button><a class="button ghost" href="${esc(meta.home)}" target="_blank" rel="noopener">Открыть ${esc(meta.name)}</a>`}<span class="status" role="status"></span></div>
${meta.auto ? "" : `<p class="why">${esc(meta.reason)}</p>`}
<details class="how"><summary>Как это работает</summary><ul><li>${meta.auto ? `Расширение публикует у тебя: по умолчанию только показывает план, отправляет с флагом --publish. Доступ: ${esc(meta.reason)}.` : "Расширение готовит текст и время напоминания; публикуешь ты."}</li><li>Лимит ${meta.limit} ${unit(p)}${meta.thread ? ", длинный текст - тредом с нумерацией" : ", длинный текст сокращается со ссылкой на оригинал"}.</li><li>${NATIVE[p] ? `Отложенный одиночный пост ставит сама площадка (${p === "mastodon" ? "от 5 минут" : "от 10 минут до 75 дней"}), тред и остальное - из очереди.` : meta.auto ? "Отложенный пост ждёт в очереди: нужен cron, который запускает sync." : "Время попадает в план как напоминание."}</li><li>Фото: до ${meta.images}. ${meta.files ? (meta.auto ? "Файлы площадка принимает, но адаптер пока даёт ссылку на оригинал." : "Файлы прикрепишь сам.") : "Файлы - ссылкой на оригинал."}</li></ul></details>
</div></article>`
  }
  const panels = ORDER.map(panel).join("")
  const tiles = ORDER.map((p, i) => `<button type="button" role="tab" class="tile" id="tab-${p}" aria-controls="preview-${p}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-platform="${p}">${logo(p, "logo tile-logo")}<span class="tile-name" aria-hidden="true">${esc(PLATFORMS[p].name)}</span><span class="mark ${PLATFORMS[p].auto ? "ok" : "paste"}">${PLATFORMS[p].auto ? "сам" : "вставь"}</span></button>`).join("")

  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Кросспостинг - пример SeoMeow</title><link rel="stylesheet" href="tokens.css"><style>${CSS}</style><script src="demo.js" defer></script></head><body>${logoSprite()}<header class="top"><a href="../../">SeoMeow / Примеры</a><button type="button" id="theme" aria-label="Переключить тему">Тема</button></header><main>
<section class="hero" aria-labelledby="hero-title"><div class="hero-head"><div><div class="eyebrow">Кросспостинг · Бета</div><h1 id="hero-title">Один пост - ${ORDER.length}&nbsp;площадок. ${auto.length}&nbsp;публикуются сами.</h1></div><a class="cta" href="../../#/ext/crosspost?open=setup">Запусти у себя</a></div>
<div class="flow"><article class="source" aria-label="Пост в блоге"><div class="source-top"><span class="avatar" aria-hidden="true">${esc(channel.name[0]!)}</span><div><b>${esc(channel.name)}</b><span>${date}</span></div></div><h2>${esc(post.title)}</h2>${post.images.length ? `<img class="source-photo" src="${esc(image.file)}" alt="" width="${image.width}" height="${image.height}">` : ""}<p class="lead">${esc(lead)}</p><a href="${esc(post.url)}" target="_blank" rel="noopener">ещё</a></article>
<svg class="fan" viewBox="0 0 80 200" aria-hidden="true" preserveAspectRatio="none"><path d="M0 100 C40 100 40 20 80 20 M0 100 C40 100 40 70 80 70 M0 100 C40 100 40 130 80 130 M0 100 C40 100 40 180 80 180"/></svg><svg class="fan-down" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16m-6-6 6 6 6-6"/></svg>
<div class="tiles" role="tablist" aria-label="Площадки">${tiles}</div></div>
<p class="legend"><span class="mark ok">сам</span> публикует расширение с твоим ключом <span class="mark paste">вставь</span> готовый текст, публикуешь ты</p></section>
<section class="panels" aria-label="Как пост выглядит на площадке">${panels}</section>
<section class="outro"><h2>Подключи свой блог</h2><a class="cta" href="../../#/ext/crosspost?open=setup">Запусти у себя</a><a href="../../docs/extension-crosspost.html">Условия API и запуск</a></section>
</main><script type="application/json" id="plans">${JSON.stringify(data).replace(/</g, "\\u003c")}</script></body></html>`
}

const check = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>`
const clip = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>`

const CSS = `@font-face{font-family:Inter;src:url(fonts/inter-cyrillic.woff2) format('woff2');font-weight:100 900;font-display:swap;unicode-range:U+0400-052F}
@font-face{font-family:Inter;src:url(fonts/inter-latin.woff2) format('woff2');font-weight:100 900;font-display:swap}
*{box-sizing:border-box}html{overflow-x:hidden}body{margin:0;background:var(--color-bg);color:var(--color-text);font-family:var(--font-sans);font-size:var(--text-base);line-height:var(--leading-normal);overflow-x:hidden}
a{color:var(--color-link);overflow-wrap:anywhere}h1,h2{color:var(--color-heading);margin:0}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
button,.button,a.cta{font:inherit;font-size:var(--text-sm);min-height:var(--control-h-sm);display:inline-flex;align-items:center;justify-content:center;gap:var(--space-2);border-radius:var(--radius-md);padding:var(--space-2) var(--space-4);cursor:pointer;text-decoration:none;white-space:nowrap}
button,.button{background:var(--color-surface);border:1px solid var(--color-border-strong);color:var(--color-text)}button:hover,.button:hover{border-color:var(--color-primary-text)}
.button.ghost{background:transparent}button.primary{background:var(--color-primary);border-color:var(--color-primary);color:var(--color-on-primary)}
:focus-visible,.button:focus-within{outline:var(--focus-width) solid var(--color-focus);outline-offset:var(--focus-offset)}
.cta{background:var(--color-primary);color:var(--color-on-primary);font-weight:var(--weight-semibold);min-height:var(--control-h)!important;font-size:var(--text-base)!important}
header.top{display:flex;justify-content:space-between;align-items:center;gap:var(--space-4);padding:var(--space-4) var(--gutter-md);border-bottom:1px solid var(--color-border)}header.top a{text-decoration:none;font-weight:var(--weight-bold)}
main{max-width:var(--container);margin:auto;padding:var(--space-8) var(--gutter-md) var(--space-12)}
.eyebrow{font-size:var(--text-sm);color:var(--color-text-secondary)}
.hero-head{display:flex;justify-content:space-between;align-items:end;gap:var(--space-6);margin-bottom:var(--space-6)}
h1{font-size:var(--text-4xl);line-height:var(--leading-tight);letter-spacing:var(--tracking-tight);margin-top:var(--space-2);max-width:22ch}
.flow{display:grid;grid-template-columns:minmax(0,300px) 64px minmax(0,1fr);align-items:center;gap:var(--space-4)}
.source{background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-2xl);padding:var(--space-5);box-shadow:var(--shadow-sm);min-width:0}
.source-top{display:flex;gap:var(--space-3);align-items:center;margin-bottom:var(--space-3)}.source-top div{display:flex;flex-direction:column;font-size:var(--text-sm)}.source-top span{color:var(--color-text-secondary);font-size:var(--text-xs)}
.source h2{font-size:var(--text-lg);line-height:var(--leading-snug);margin-bottom:var(--space-3)}
.source-photo{display:block;width:100%;height:120px;object-fit:cover;border-radius:var(--radius-lg);margin-bottom:var(--space-3)}
.lead{font-size:var(--text-sm);color:var(--color-text-secondary);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;margin:0 0 var(--space-1)}
.source>a{font-size:var(--text-sm)}
.fan{width:64px;height:220px;fill:none;stroke:var(--color-border-strong);stroke-width:2;vector-effect:non-scaling-stroke}.fan path{vector-effect:non-scaling-stroke}.fan-down{display:none}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--space-3)}
.tile{position:relative;flex-direction:column;gap:var(--space-2);min-height:96px;padding:var(--space-4) var(--space-2) var(--space-3);border-radius:var(--radius-xl);border:1px solid var(--color-border);background:var(--color-surface);white-space:normal}
.tile[aria-selected=true]{border-color:var(--color-primary);box-shadow:0 0 0 1px var(--color-primary),var(--shadow-sm)}
.tile-logo{width:36px;height:36px;color:var(--color-heading)}.tile-name{font-size:var(--text-xs);line-height:var(--leading-snug);text-align:center;overflow-wrap:anywhere}
.mark{font-size:var(--text-xs);font-weight:var(--weight-semibold);line-height:1;border-radius:var(--radius-full);padding:var(--space-1) var(--space-2)}
.tile .mark{position:absolute;top:var(--space-2);right:var(--space-2)}
.mark.ok,.chip.ok{background:var(--color-success-soft);color:var(--color-success)}.mark.paste,.chip.paste{background:var(--color-warning-soft);color:var(--color-warning)}
.legend{font-size:var(--text-xs);color:var(--color-text-secondary);margin:var(--space-4) 0 0;text-align:right}.legend .mark{margin-left:var(--space-3)}
.panels{margin-top:var(--space-10)}
.stage{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:var(--space-8);align-items:start}
.device{background:var(--color-surface);border:1px solid var(--color-border);border-top:3px solid var(--brand);border-radius:var(--radius-2xl);box-shadow:var(--shadow-lg);overflow:hidden;min-width:0}
.app-bar{display:flex;align-items:center;gap:var(--space-3);padding:var(--space-3) var(--space-4);border-bottom:1px solid var(--color-border)}.app-bar b{font-size:var(--text-sm)}.app-logo{width:24px;height:24px;color:var(--color-heading)}
.chip{display:inline-flex;align-items:center;gap:var(--space-1);font-size:var(--text-xs);font-weight:var(--weight-semibold);border-radius:var(--radius-full);padding:var(--space-1) var(--space-3);background:var(--color-neutral-soft);color:var(--color-text-secondary);white-space:nowrap}.app-bar .chip{margin-left:auto}
.chip svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}
.thread{list-style:none;margin:0;padding:var(--space-2) var(--space-4)}
.post{position:relative;display:grid;grid-template-columns:40px minmax(0,1fr);gap:var(--space-3);padding:var(--space-3) 0}
.is-thread .post:not(:last-child):not(:has(+ [hidden]))::before{content:"";position:absolute;left:19px;top:56px;bottom:-4px;width:2px;background:var(--color-border-strong);border-radius:2px}
.avatar{width:40px;height:40px;border-radius:var(--radius-full);display:inline-flex;align-items:center;justify-content:center;font-weight:var(--weight-bold);background:var(--color-accent-soft);color:var(--color-primary-text);flex:none}
.who{display:flex;flex-wrap:wrap;gap:0 var(--space-2);font-size:var(--text-sm);align-items:baseline}.who span{color:var(--color-text-secondary);font-size:var(--text-xs)}
.txt{white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--text-sm);line-height:var(--leading-relaxed);margin-top:var(--space-1)}
.txt textarea{width:100%;min-height:calc(var(--space-24) * 1.5);font:inherit;line-height:var(--leading-relaxed);padding:var(--space-2);border-radius:var(--radius-md);border:1px solid var(--color-border-strong);background:var(--color-bg);color:var(--color-text);resize:vertical}
.post.over textarea{border-color:var(--color-danger)}
.media{margin:var(--space-3) 0 0}.media img{display:block;width:100%;max-height:240px;object-fit:cover;border-radius:var(--radius-lg);border:1px solid var(--color-border)}
.media.local{display:inline-block;width:calc(50% - var(--space-2));margin-right:var(--space-2)}.media.local img{height:120px}
.files{display:flex;flex-wrap:wrap;gap:var(--space-2)}.files:not(:empty){margin-top:var(--space-3)}
.file{display:inline-flex;flex-direction:column;border:1px solid var(--color-border);border-radius:var(--radius-md);padding:var(--space-2) var(--space-3);font-size:var(--text-xs);max-width:100%}.file b{overflow-wrap:anywhere}.file span{color:var(--color-text-secondary)}
.post-foot{display:flex;justify-content:flex-end;margin-top:var(--space-2)}
.ring{display:inline-flex;align-items:center;gap:var(--space-1);font-size:var(--text-xs);color:var(--color-text-secondary)}.ring svg{width:20px;height:20px;transform:rotate(-90deg)}.ring circle{fill:none;stroke:var(--color-border);stroke-width:3}.ring .fill{stroke:var(--brand)}.ring.over .fill{stroke:var(--color-danger)}.ring.over .left{color:var(--color-danger);font-weight:var(--weight-semibold)}
.more{margin:0 var(--space-4) var(--space-4) calc(var(--space-4) + 52px);border:none;background:none;color:var(--color-link);padding:var(--space-1) 0;min-height:var(--touch-target)}
.controls{display:flex;flex-direction:column;gap:var(--space-5);min-width:0}
fieldset{border:none;margin:0;padding:0;min-width:0}legend{font-size:var(--text-xs);font-weight:var(--weight-semibold);color:var(--color-text-secondary);margin-bottom:var(--space-2);text-transform:uppercase;letter-spacing:var(--tracking-wide)}
.seg{display:flex;flex-wrap:wrap;gap:var(--space-2)}.seg label{position:relative}.seg input{position:absolute;opacity:0;inset:0;cursor:pointer}.seg span{display:inline-flex;align-items:center;min-height:var(--control-h-sm);padding:var(--space-1) var(--space-3);border:1px solid var(--color-border-strong);border-radius:var(--radius-full);font-size:var(--text-sm)}.seg input:checked+span{background:var(--color-primary);border-color:var(--color-primary);color:var(--color-on-primary)}.seg input:focus-visible+span{outline:var(--focus-width) solid var(--color-focus);outline-offset:var(--focus-offset)}
.when-row{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center}.when-row span{display:inline-flex;gap:var(--space-2);align-items:center}
select,input[type=number],input[type=datetime-local]{font:inherit;font-size:var(--text-sm);min-height:var(--control-h-sm);border:1px solid var(--color-border-strong);border-radius:var(--radius-md);background:var(--color-surface);color:var(--color-text);padding:0 var(--space-2);max-width:100%}input[type=number]{width:5.5em}
.tz{font-size:var(--text-xs);color:var(--color-text-secondary)}
.when-out{display:block;font-size:var(--text-sm);margin-top:var(--space-2)}.when-out small{color:var(--color-text-secondary);font-size:var(--text-xs)}
.attach,.actions{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center}.status{font-size:var(--text-sm);color:var(--color-text-secondary)}
.why{font-size:var(--text-xs);color:var(--color-text-secondary);margin:0}
.how{font-size:var(--text-sm);border-top:1px solid var(--color-border);padding-top:var(--space-3)}.how summary{cursor:pointer;color:var(--color-link)}.how ul{padding-left:var(--space-5);color:var(--color-text-secondary);font-size:var(--text-xs)}
.outro{margin-top:var(--space-12);display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-4);padding:var(--space-6);border-radius:var(--radius-2xl);background:var(--color-bg-subtle);border:1px solid var(--color-border)}.outro h2{font-size:var(--text-2xl);margin-right:auto}.outro a:not(.cta){font-size:var(--text-sm)}
[hidden]{display:none!important}
@media(max-width:1023px){.flow{grid-template-columns:minmax(0,1fr)}.fan{display:none}.fan-down{display:block;width:32px;height:32px;margin:auto;fill:none;stroke:var(--color-border-strong);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.source{display:grid;grid-template-columns:minmax(0,1fr) 96px;column-gap:var(--space-4)}.source>*{grid-column:1}.source-photo{grid-column:2;grid-row:1/span 4;height:96px;margin:0}.stage{grid-template-columns:minmax(0,1fr)}}
@media(max-width:767px){header.top{padding:var(--space-3) var(--gutter)}main{padding:var(--space-5) var(--gutter) var(--space-10)}.hero-head{flex-direction:column;align-items:stretch;gap:var(--space-4);margin-bottom:var(--space-4)}h1{font-size:var(--text-2xl)}.source{padding:var(--space-4)}.lead{-webkit-line-clamp:3}.tiles{grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--space-2)}.tile{min-height:96px;gap:var(--space-1);padding:var(--space-3) var(--space-1) var(--space-2)}.tile .mark{position:static;order:3}.tile-logo{width:30px;height:30px}.legend{text-align:left}.legend .mark{margin-left:0}.panels{margin-top:var(--space-6)}.stage{gap:var(--space-5)}.thread{padding:var(--space-1) var(--space-3)}.more{margin-left:calc(var(--space-3) + 52px)}.outro{flex-direction:column;align-items:stretch;text-align:center}.outro h2{margin:0}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}`

export function buildCrosspostDemo(outDir: string): void {
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, "index.html"), demoHtml())
  cpSync(join(ROOT, "site/tokens.css"), join(outDir, "tokens.css"))
  cpSync(join(ROOT, "site/fonts"), join(outDir, "fonts"), { recursive: true })
  cpSync(join(ROOT, "extensions/crosspost/src/preview.js"), join(outDir, "demo.js"))
  cpSync(join(DEMO, saved().image.file), join(outDir, saved().image.file))
}
