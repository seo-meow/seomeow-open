/**
 * "Подписаться на канал": live subscriber count from the public API and a button to the channel.
 * Try it: change the text or the colours below and save, the preview reloads the frame.
 */
import { defineBlock } from "../lib/block.js"
import { html, plural, safeHref, safeSrc } from "../lib/html.js"

const TEXT = {
  ru: { cta: "Подписаться", subs: (n) => `${n.toLocaleString("ru-RU")} ${plural(n, "подписчик", "подписчика", "подписчиков")}`, lead: "Новые посты приходят в Telegram раньше, чем в блог." },
  en: { cta: "Subscribe", subs: (n) => `${n.toLocaleString("en-US")} subscribers`, lead: "New posts reach Telegram before the blog." },
}

export default defineBlock({
  id: "subscribe",
  title: { ru: "Подписка на канал", en: "Subscribe to the channel" },
  slots: ["site-header", "post-bottom", "sidebar", "site-footer"],
  minHeight: 96,

  async load({ api }) {
    const channel = await api.channel()
    if (!channel) return null
    return {
      name: channel.name,
      subscribers: Number(channel.subscribers) || 0,
      avatar: api.asset(channel.image),
      link: channel.tgLink,
    }
  },

  render({ data, slot, lang }) {
    if (!data) return html``
    const t = TEXT[lang] ?? TEXT.ru
    const compact = slot === "site-header"
    return html`<div class="sub ${compact ? "sub-compact" : "sm-card"}">
  ${data.avatar ? html`<img class="sub-avatar" src="${safeSrc(data.avatar)}" alt="" width="48" height="48">` : ""}
  <div class="sub-text">
    <p class="sm-title">${data.name}</p>
    <p class="sm-muted"><span data-count="${data.subscribers}">${t.subs(data.subscribers)}</span>${compact ? "" : html` · ${t.lead}`}</p>
  </div>
  <a class="sm-btn" href="${safeHref(data.link)}" target="_blank" rel="noopener">${t.cta}</a>
</div>`
  },

  css: `
.sub{display:flex;align-items:center;gap:16px}
.sub-compact{padding:12px 4px}
.sub-avatar{width:48px;height:48px;border-radius:999px;object-fit:cover;flex:none}
.sub-text{flex:1;min-width:0}
.sub-text p{margin:0}
.sub-compact .sm-title{font-size:16px}
@media (max-width:480px){.sub{flex-wrap:wrap}.sub .sm-btn{width:100%}}
`,

  // Runs inside the sandboxed frame: counts up to the live number once.
  script: `
(function(){var el=document.querySelector("[data-count]");if(!el||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
var end=Number(el.dataset.count),text=el.textContent,start=performance.now();
function tick(now){var p=Math.min(1,(now-start)/700),v=Math.round(end*(1-Math.pow(1-p,3)));el.textContent=text.replace(/^[\\d\\s,.\\u00a0\\u202f]+/,v.toLocaleString(document.documentElement.lang==="en"?"en-US":"ru-RU")+" ");if(p<1)requestAnimationFrame(tick)}
requestAnimationFrame(tick)})();
`,
})
