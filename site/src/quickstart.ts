/**
 * The first screen of "Создать расширение" and "Доработать под себя": the block starter in one
 * click (StackBlitz, or bolt.new with an AI chat), one-click deploy (Cloudflare Workers, Vercel)
 * and the AI prompt.
 * The starter lives in templates/block-starter; its README carries the same three links
 * (site/test/quickstart.test.ts keeps them in sync).
 */
import type { Lang } from "./i18n.js"

export const STARTER_REPO = "seo-meow/seomeow-open"
/** The only place with the branch: "feat/phase-0" until PR #1 is merged, then "main". */
export const STARTER_REF = "feat/phase-0"
export const STARTER_PATH = "templates/block-starter"
export const STARTER_TREE_URL = `https://github.com/${STARTER_REPO}/tree/${STARTER_REF}/${STARTER_PATH}`
/** Opens the starter in StackBlitz (WebContainers): npm run dev starts by itself (.stackblitzrc). */
export const STACKBLITZ_URL = `https://stackblitz.com/github/${STARTER_REPO}/tree/${STARTER_REF}/${STARTER_PATH}?file=src%2Fblocks%2Fsubscribe.js`
/**
 * Opens the same folder in bolt.new (WebContainers plus an AI chat). bolt.new imports a GitHub
 * subfolder of a branch by this address without sign-in; the chat itself needs a bolt.new account.
 * The AI reads AGENTS.md of the starter (bolt.new picks up agents.md by itself).
 */
export const BOLT_URL = `https://bolt.new/~/github.com/${STARTER_REPO}/tree/${STARTER_REF}/${STARTER_PATH}`
export const CLOUDFLARE_DEPLOY_URL = `https://deploy.workers.cloudflare.com/?url=${encodeURIComponent(STARTER_TREE_URL)}`
export const VERCEL_DEPLOY_URL =
  `https://vercel.com/new/clone?repository-url=${encodeURIComponent(STARTER_TREE_URL)}` +
  `&project-name=seomeow-blocks&env=SEOMEOW_CHANNEL&envDescription=${encodeURIComponent("Telegram username of your channel")}`

const ICON = {
  play: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>`,
  cloud: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  sparkles: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>`,
}

const TEXT = {
  ru: {
    kicker: "Без установки, около минуты",
    title: "Твой блок на настоящем блоге SeoMeow",
    lead: "Открой стартовый проект в браузере: слева код блока, справа живая страница публичного блога. Сохраняешь файл, блок обновляется.",
    open: "Открыть в браузере за 10 секунд",
    openSub: "StackBlitz, ничего ставить не нужно",
    ai: "Открыть с ИИ (bolt.new)",
    aiSub: "Тот же проект и чат с ИИ, который уже знает контракт блока; для чата нужен вход в bolt.new",
    deploy: "Развернуть",
    deploySub: "Свой сервис блоков одной кнопкой",
    prompt: "Скопировать промпт для ИИ-чата",
    promptSub: "Claude Code, Cursor или Codex сделает остальное",
    showLabel: "Как это выглядит: код блока и страница блога с ним",
    slot: "слот post-bottom",
    sample: "Демо-канал",
    subs: "1 284 подписчика",
    subscribe: "Подписаться",
    postTitle: "Как канал находят ИИ-ассистенты",
    safe: "Блок работает в изолированном iframe с другого домена: он не видит ни кабинет, ни данные читателей, ни другие каналы. На блоге канала блоки появятся, когда команда SeoMeow включит слоты (RFC 0002); до этого они живут в песочнице и на твоём сервисе.",
    local: "В своём редакторе:",
    localNote: "npx заработает после публикации пакетов в npm; до этого запускай из репозитория.",
    rfc: "Как устроена безопасность",
  },
  en: {
    kicker: "Nothing to install, about a minute",
    title: "Your block on a real SeoMeow blog",
    lead: "Open the starter in your browser: block code on the left, a live public blog page on the right. Save the file and the block updates.",
    open: "Open in the browser in 10 seconds",
    openSub: "StackBlitz, nothing to install",
    ai: "Open with AI (bolt.new)",
    aiSub: "The same project plus an AI chat that already knows the block contract; the chat needs a bolt.new account",
    deploy: "Deploy",
    deploySub: "Your own block service in one click",
    prompt: "Copy the prompt for an AI chat",
    promptSub: "Claude Code, Cursor or Codex does the rest",
    showLabel: "What it looks like: block code and a blog page with the block",
    slot: "slot post-bottom",
    sample: "Demo channel",
    subs: "1,284 subscribers",
    subscribe: "Subscribe",
    postTitle: "How AI assistants find a channel",
    safe: "The block runs in an isolated iframe from another domain: it cannot see the dashboard, readers' data or other channels. Blocks appear on a channel's blog once the SeoMeow team turns slots on (RFC 0002); until then they live in the sandbox and on your service.",
    local: "In your own editor:",
    localNote: "npx works once the packages are on npm; until then, run it from the repository.",
    rfc: "How the isolation works",
  },
} satisfies Record<Lang, Record<string, string>>

export const LOCAL_COMMAND = "npx create-seomeow-extension my-blocks --template block && cd my-blocks && npm run dev"

function escHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c)
}

/** The quickstart block. `rfcHref` is the built RFC 0002 page. */
export function renderQuickstart(lang: Lang, rfcHref: string): string {
  const t = TEXT[lang]
  const e = escHtml
  const code = [
    ["k", "export default "],
    ["f", "defineBlock"],
    ["p", "({"],
    ["", "\n  id: "],
    ["s", '"subscribe"'],
    ["", ",\n  slots: ["],
    // The same slots as the real src/blocks/subscribe.js (site/test/quickstart.test.ts checks it).
    ["s", '"site-header"'],
    ["", ", "],
    ["s", '"post-bottom"'],
    ["", ", "],
    ["s", '"sidebar"'],
    ["", ", "],
    ["s", '"site-footer"'],
    ["", "],\n  "],
    ["k", "async "],
    ["f", "load"],
    ["", "({ api }) {\n    "],
    ["k", "return "],
    ["", "api."],
    ["f", "channel"],
    ["", "()\n  },\n  "],
    ["f", "render"],
    ["", "({ data }) {\n    "],
    ["k", "return "],
    ["f", "html"],
    ["s", "`<a class=\"sm-btn\">${data.name}</a>`"],
    ["", "\n  },\n"],
    ["p", "})"],
  ]
    .map(([cls, text]) => (cls ? `<span class="qs-${cls}">${e(text ?? "")}</span>` : e(text ?? "")))
    .join("")
  return `<section class="qs" data-quickstart aria-labelledby="qs-title">
  <div class="qs-head">
    <p class="qs-kicker">${e(t.kicker)}</p>
    <h3 id="qs-title" class="qs-title">${e(t.title)}</h3>
    <p class="qs-lead">${e(t.lead)}</p>
  </div>
  <div class="qs-actions">
    <a class="qs-action qs-action-main" href="${e(STACKBLITZ_URL)}" target="_blank" rel="noopener" data-qs="stackblitz">
      <span class="qs-icon">${ICON.play}</span><span class="qs-text"><strong>${e(t.open)}</strong><span>${e(t.openSub)}</span></span>
    </a>
    <a class="qs-action" href="${e(BOLT_URL)}" target="_blank" rel="noopener" data-qs="bolt">
      <span class="qs-icon">${ICON.sparkles}</span><span class="qs-text"><strong>${e(t.ai)}</strong><span>${e(t.aiSub)}</span></span>
    </a>
    <div class="qs-action qs-deploy">
      <span class="qs-icon">${ICON.cloud}</span><span class="qs-text"><strong>${e(t.deploy)}</strong><span>${e(t.deploySub)}</span></span>
      <span class="qs-deploy-row">
        <a class="btn qs-btn" href="${e(CLOUDFLARE_DEPLOY_URL)}" target="_blank" rel="noopener" data-qs="cloudflare">Cloudflare Workers</a>
        <a class="btn qs-btn" href="${e(VERCEL_DEPLOY_URL)}" target="_blank" rel="noopener" data-qs="vercel">Vercel</a>
      </span>
    </div>
    <button type="button" class="qs-action" data-copy-prompt data-qs="prompt">
      <span class="qs-icon">${ICON.copy}</span><span class="qs-text"><strong data-copy-label>${e(t.prompt)}</strong><span>${e(t.promptSub)}</span></span>
    </button>
  </div>
  <figure class="qs-show" aria-label="${e(t.showLabel)}">
    <pre class="qs-code" aria-hidden="true"><span class="qs-file">src/blocks/subscribe.js</span>${code}</pre>
    <div class="qs-blog" aria-hidden="true">
      <div class="qs-blog-bar"><i></i><i></i><i></i></div>
      <div class="qs-blog-body">
        <p class="qs-blog-title">${e(t.postTitle)}</p>
        <span class="qs-line"></span><span class="qs-line"></span><span class="qs-line qs-line-short"></span>
        <div class="qs-slot">
          <span class="qs-slot-name">${e(t.slot)}</span>
          <div class="qs-block"><span class="qs-avatar"></span><span class="qs-block-text"><strong>${e(t.sample)}</strong><span>${e(t.subs)}</span></span><span class="qs-block-btn">${e(t.subscribe)}</span></div>
        </div>
      </div>
    </div>
  </figure>
  <p class="qs-safe"><span class="qs-icon-sm">${ICON.shield}</span><span>${e(t.safe)} <a href="${e(rfcHref)}">${e(t.rfc)}</a></span></p>
  <p class="qs-local">${e(t.local)} <code>${e(LOCAL_COMMAND)}</code> <span class="muted">${e(t.localNote)}</span></p>
</section>`
}
