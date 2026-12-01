import { channelBaseUrl, type ExtensionManifest } from "@seomeow/sdk"
import { displayName, isCoreExtension } from "./guides.js"
import { DASHBOARD_EXTENSIONS_PATH, IS_AI_READY_URL, PUBLIC_SITE_URL } from "./config.js"
import { extensionDoc } from "./docs.js"
import { type Lang, REPO_URL } from "./i18n.js"

/**
 * One short copy-paste prompt (at most 12 lines) for an AI coding chat. It takes a developer from
 * zero to a running extension: MCP → scaffold → install → tests → dev server → signed test event → PR.
 */

export const ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/
export const AGENT_TOOLS = ["claude", "cursor", "codex"] as const
export type AgentTool = (typeof AGENT_TOOLS)[number]
export const TOOL_NAMES: Record<AgentTool, string> = { claude: "Claude Code", cursor: "Cursor", codex: "Codex" }

const MCP_PACKAGE = "npx -y @seomeow/mcp"
export const MCP_COMMANDS: Record<AgentTool, string> = {
  claude: `claude mcp add seomeow -- ${MCP_PACKAGE}`,
  codex: `codex mcp add seomeow -- ${MCP_PACKAGE}`,
  cursor: `~/.cursor/mcp.json → {"mcpServers":{"seomeow":{"command":"npx","args":["-y","@seomeow/mcp"]}}}`,
}
export const CREATE_COMMAND = (id: string) => `npx create-seomeow-extension ${id}`
/** Your own version of a catalog extension: its manifest as the start, with forked_from. */
export const FORK_COMMAND = (id: string, from: string) => `npx create-seomeow-extension ${id} --from ${from}`
/** Pages of the docs built into the site, as absolute URLs for prompts. */
export const SITE_DOC = (slug: string) => `${PUBLIC_SITE_URL}/docs/${slug}.html`
const REPO = REPO_URL.replace(/^https:\/\//, "")

export type PromptMode = "new" | "customize"
export const MAX_PROMPT_LINES = 12

/** id for "customize": the extension's own id when it has a public repo, else a new id next to it (my-<id>). */
export function customizeId(ext: ExtensionManifest): string {
  if (ext.repo) return ext.id
  return `my-${ext.id}`.slice(0, 50).replace(/-+$/, "")
}

export function devPrompt(lang: Lang, tool: AgentTool, mode: PromptMode, id: string, ext?: ExtensionManifest): string {
  const ru = lang === "ru"
  const target = mode === "customize" ? ext : undefined
  const mcp = ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`
  const scaffold = ru
    ? `Создай проект ~/dev/${id} тулом scaffold_extension (запасной путь: ${CREATE_COMMAND(id)}).`
    : `Create ~/dev/${id} with the scaffold_extension tool (fallback: ${CREATE_COMMAND(id)}).`

  let head: string
  let start: string[]
  if (!target) {
    head = ru ? `Сделай расширение SeoMeow «${id}» и запусти его локально.` : `Build the SeoMeow extension "${id}" and run it locally.`
    start = [scaffold]
  } else {
    const name = displayName(target, lang)
    head = ru ? `Доработай под меня расширение SeoMeow «${name}» (${target.id}).` : `Customize the SeoMeow extension "${name}" (${target.id}) for me.`
    const get = target.repo
      ? ru
        ? `Склонируй ${target.repo} в ~/dev/${id} (нет прав — сделай форк).`
        : `Clone ${target.repo} into ~/dev/${id} (fork it if I have no write access).`
      : ru
        ? `Создай ~/dev/${id} из манифеста «${name}»: scaffold_extension с from_id "${target.id}" (запасной путь: ${FORK_COMMAND(id, target.id)}). В extension.yaml будет forked_from: ${target.id}.`
        : `Create ~/dev/${id} from the "${name}" manifest: scaffold_extension with from_id "${target.id}" (fallback: ${FORK_COMMAND(id, target.id)}). extension.yaml gets forked_from: ${target.id}.`
    start = [get, ru ? "Спроси меня, что изменить." : "Ask me what to change."]
  }

  const steps = [
    mcp,
    ...start,
    ru ? "npm install && npm test — тесты должны пройти." : "npm install && npm test; the tests must pass.",
    ru ? "Нет .env — скопируй .env.example и задай SEOMEOW_WEBHOOK_SECRET." : "No .env? Copy .env.example and set SEOMEOW_WEBHOOK_SECRET.",
    ru ? "npm start, затем npm run send-test-event -- 42-test → жду 200." : "npm start, then npm run send-test-event -- 42-test → expect 200.",
    ru ? "Покажи, где логика (onEvent в src/server.js)." : "Show me where the logic goes (onEvent in src/server.js).",
    ru
      ? `Объясни, как открыть PR с registry/extensions/${id}/extension.yaml в ${REPO}.`
      : `Explain how to open a PR with registry/extensions/${id}/extension.yaml to ${REPO}.`,
  ]
  const doc = target ? extensionDoc(target.id) : undefined
  const about = doc ? (ru ? `, устройство расширения: ${SITE_DOC(doc.slug)}` : `, how the extension works: ${SITE_DOC(doc.slug)}`) : ""
  const rules =
    mode === "customize"
      ? ru
        ? `Правила: ${SITE_DOC("agents")}, выпуск своей версии: ${SITE_DOC("publish-your-version")}${about}`
        : `Rules: ${SITE_DOC("agents")}, releasing your version: ${SITE_DOC("publish-your-version")}${about}`
      : ru
        ? `Правила репозитория: ${SITE_DOC("agents")}`
        : `Repository rules: ${SITE_DOC("agents")}`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), rules].join("\n")
}

/**
 * "Set up with your AI chat": a prompt that connects the SeoMeow MCP and walks the channel owner
 * through turning on and configuring one extension. MCP is read-only today, so the chat explains
 * the dashboard steps and prepares a settings JSON checked by draft_extension_settings.
 */
export function setupPrompt(lang: Lang, tool: AgentTool, ext: ExtensionManifest, channel = ""): string {
  const ru = lang === "ru"
  const name = displayName(ext, lang)
  const settings = Boolean(ext.settings && Object.keys(ext.settings.properties ?? {}).length > 0)
  const ch = channel.trim()
  let blog = `https://<${ru ? "канал" : "channel"}>.seomeow.com`
  try {
    if (ch) blog = channelBaseUrl(ch)
  } catch {
    // Not a channel name: keep the placeholder; the chat asks.
  }
  const dashboard = `${blog}${DASHBOARD_EXTENSIONS_PATH}`
  const head = ru
    ? `Помоги настроить расширение SeoMeow «${name}» (${ext.id}) для моего канала ${ch || "(спроси у меня)"}.`
    : `Help me set up the SeoMeow extension "${name}" (${ext.id}) for my channel ${ch || "(ask me)"}.`
  const args = ch ? `id "${ext.id}", channel "${ch}"` : `id "${ext.id}"`
  if (isCoreExtension(ext.id)) return coreSetupPrompt(ru, tool, args, ext.id, ch, blog, dashboard, name)
  if (ext.status === "planned") return plannedSetupPrompt(ru, tool, args, ext, ch, dashboard, settings, name)
  if (ext.id === "embed") return embedSetupPrompt(ru, tool, args, ch, dashboard, name)
  if (ext.id === "rss") return rssSetupPrompt(ru, tool, args, ch, blog, dashboard, name)
  if (ext.id === "indexnow") return indexnowSetupPrompt(ru, tool, args, ch, blog, dashboard, name)
  if (ext.id === "youtube-transcript") return youtubeTranscriptSetupPrompt(ru, tool, args, ch, dashboard, name)
  if (ext.id === "ai-alt") return aiAltSetupPrompt(ru, tool, args, ch, dashboard, name)
  if (ext.id === "insights") return insightsSetupPrompt(ru, tool, args, ch, dashboard, name)
  if (ext.id === "max-export") return maxExportSetupPrompt(ru, tool, args, ch, dashboard, name)
  if (ext.id === "is-ai-ready") return isAiReadySetupPrompt(ru, tool, args, ch, blog, dashboard, name)
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи шаги простыми словами.` : `Call get_extension_setup (${args}) and explain the steps in plain words.`,
    ...(settings
      ? [
          ru ? "Спроси, чего я хочу добиться, и предложи значения настроек." : "Ask what I want to achieve and propose setting values.",
          ru ? "Проверь их тулом draft_extension_settings и покажи готовый JSON." : "Check them with draft_extension_settings and show the final JSON.",
        ]
      : []),
    ru
      ? `Скажи, где в кабинете (${dashboard}) включить расширение${settings ? " и сохранить настройки" : ""}, и как проверить, что оно работает.`
      : `Tell me where in the dashboard (${dashboard}) to turn it on${settings ? " and save the settings" : ""}, and how to check it works.`,
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/${ext.id}`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/${ext.id}`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for a planned extension: it cannot be turned on yet, so the chat says
 * so plainly, prepares the settings as a draft for launch day and points to the build plan when the
 * extension has one. For comments it also checks the discussion group the comments will come from.
 */
function plannedSetupPrompt(ru: boolean, tool: AgentTool, args: string, ext: ExtensionManifest, channel: string, dashboard: string, settings: boolean, name: string): string {
  const head = ru
    ? `Помоги подготовиться к расширению SeoMeow «${name}» (${ext.id}) для моего канала ${channel || "(спроси у меня)"}.`
    : `Help me get ready for the SeoMeow extension "${name}" (${ext.id}) for my channel ${channel || "(ask me)"}.`
  const doc = extensionDoc(ext.id)
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи простыми словами, что расширение будет делать.` : `Call get_extension_setup (${args}) and explain in plain words what the extension will do.`,
    ru
      ? `Скажи прямо: расширение ещё в разработке, в кабинете (${dashboard}) оно в разделе «Скоро» без переключателя, включить его пока нельзя и проверить на блоге нечего.`
      : `Say plainly: the extension is still in development, the dashboard (${dashboard}) lists it under “Скоро” (coming soon) with no switch, it cannot be turned on yet and there is nothing to check on the blog.`,
    ...(ext.id === "comments"
      ? [
          ru
            ? "Спроси, привязана ли к каналу группа обсуждений, и если нет, объясни, как привязать: Telegram, настройки канала, «Обсуждение». Добавь, что кнопка «Обсудить в Telegram» под постами уже есть в блоге."
            : "Ask whether a discussion group is linked to the channel, and if not, explain how: Telegram, channel settings, “Discussion”. Add that the “Обсудить в Telegram” button under posts is already on the blog.",
        ]
      : []),
    ...(ext.id === "site-sync"
      ? [
          ru
            ? `Покажи, что мой сайт может забирать посты уже сейчас: вызови list_posts и get_post для канала и объясни, как сервер сайта делает то же через открытый API (https://<канал>.seomeow.com/api/v1/posts и /api/v1/posts/{slug}) без расширения.`
            : `Show that my site can pull posts already: call list_posts and get_post for the channel and explain how the site's server does the same through the open API (https://<channel>.seomeow.com/api/v1/posts and /api/v1/posts/{slug}) without the extension.`,
          ru
            ? "Спроси, какой адрес будет у страницы поста на моём сайте, и могу ли я добавить TXT-запись в DNS или мета-тег на главную. Объясни, что canonical и редирект включатся только после подтверждения домена, и посоветуй начать с keep."
            : "Ask what address a post page will have on my site and whether I can add a DNS TXT record or a meta tag to the home page. Explain that canonical and redirect turn on only after the domain check, and suggest starting with keep.",
        ]
      : []),
    ...(ext.id === "custom-domain"
      ? [
          ru
            ? "Вызови get_channel и назови текущий адрес блога (https://<канал>.seomeow.com): сегодня блог работает только там. Спроси, какой домен я хочу и есть ли у меня доступ к его DNS; посоветуй поддомен своего сайта (blog.example.com), а не корневой домен."
            : "Call get_channel and name the blog's current address (https://<channel>.seomeow.com): today the blog works only there. Ask which domain I want and whether I can edit its DNS; suggest a subdomain of my site (blog.example.com) rather than the root domain.",
          ru
            ? "Объясни, что после запуска понадобится CNAME-запись с моего домена на <канал>.seomeow.com (в Cloudflare без проксирования), а сейчас в DNS ничего добавлять не нужно: пока расширения нет, домен откроет ошибку."
            : "Explain that after launch I will need a CNAME record from my domain to <channel>.seomeow.com (in Cloudflare without proxying), and that nothing should be added to DNS now: until the extension exists the domain would open an error.",
        ]
      : []),
    ...(ext.id === "translate"
      ? [
          ru
            ? "Вызови list_posts для канала и назови, сколько постов в архиве. Объясни, что после запуска новые посты будут переводиться сами, а архив - только после подтверждения в кабинете, и что сегодня у блога нет ни адресов /en/, ни ссылок hreflang."
            : "Call list_posts for the channel and name how many posts the archive has. Explain that after launch new posts will be translated on their own and the archive only after a confirmation in the dashboard, and that today the blog has no /en/ addresses and no hreflang links.",
          ru
            ? "Спроси, на каком языке пишется канал и на каких языках читают мои клиенты; посоветуй начать с 1-2 языков. Спроси, что не переводить: название канала, бренды, продукты, имена."
            : "Ask which language the channel is written in and which languages my customers read; suggest starting with 1-2 languages. Ask what must stay untranslated: the channel name, brands, products, names.",
        ]
      : []),
    ...(ext.id === "book"
      ? [
          ru
            ? "Вызови list_posts и list_tags для канала: назови, сколько постов в архиве (totalPosts), покажи теги, для 2-3 интересных мне тегов узнай число постов через list_posts с tag и предложи период или теги для первой книги. Объясни, что сегодня собрать книгу нельзя; рекламные посты в неё не попадут, а пересланные исключаются, когда у поста есть признак пересылки (у старых постов он может не определиться)."
            : "Call list_posts and list_tags for the channel: name how many posts the archive has (totalPosts), show the tags, get the post count for 2-3 tags I care about through list_posts with tag, and suggest a period or tags for the first book. Explain that no book can be built today; ad posts will not go into it, and forwarded posts are left out when the post carries a forward mark (older posts may have none).",
          ru
            ? "Спроси, для чего книга: подарок читателям, лид-магнит или тираж в типографии; от этого зависят форматы и обложка. Посоветуй редактуру «Бережно»: голос автора сохраняется."
            : "Ask what the book is for: a gift for readers, a lead magnet or a print run; the formats and the cover depend on it. Suggest the «Бережно» (light) editing: the author's voice stays.",
        ]
      : []),
    ...(ext.id === "audio2text"
      ? [
          ru
            ? "Вызови list_posts (size 30) для канала и найди короткие посты: у поста с голосовым или видео в блоге есть только подпись. Объясни, что пост, где меньше 150 букв и цифр, блог закрывает от поисковиков (noindex), а голосовое или кружок без подписи вообще не становится постом. Если у тебя есть доступ к сети, проверь заголовки https://<канал>.seomeow.com/cdn/m/<номер> (номер - число в начале slug): audio/ogg - голосовое, video/mp4 - видео."
            : "Call list_posts (size 30) for the channel and find the short posts: a post with a voice message or video has only its caption on the blog. Explain that the blog hides a post with under 150 letters and digits from search engines (noindex), and a voice message or round video without a caption does not become a post at all. If you have network access, check the headers of https://<channel>.seomeow.com/cdn/m/<number> (the number at the start of the slug): audio/ogg is a voice message, video/mp4 a video.",
          ru
            ? "Спроси, сколько голосовых, кружков и видео я публикую в месяц и какой они длины, и посоветуй до запуска добавлять к ним подпись в 1-2 строки, о чём запись. Скажи, что движок распознавания и цена ещё не выбраны."
            : "Ask how many voice messages, round videos and videos I post a month and how long they are, and suggest adding a 1-2 line caption about the recording until launch. Say that the speech recognition engine and the price are not chosen yet.",
        ]
      : []),
    ...(ext.id === "avatar"
      ? [
          ru
            ? "Вызови list_posts (size 50) для канала и назови, сколько постов в архиве (totalPosts). Прочитай get_post 10-15 последних постов без рекламы (isAdvertising) и сделай короткий разбор: 3-5 главных тем со ссылками на посты, какой у меня тон, 3 идеи постов на темы, о которых давно не было. Скажи, что это делает модель этого чата, а не SeoMeow, и только по прочитанным постам."
            : "Call list_posts (size 50) for the channel and name how many posts the archive has (totalPosts). Read 10-15 of the latest non-ad posts (isAdvertising) with get_post and make a short analysis: 3-5 main themes with links to the posts, my tone, 3 post ideas on themes I have not covered for a while. Say this is done by this chat's model, not SeoMeow, and only over the posts it read.",
          ru
            ? "Объясни, что search_posts находит посты, где есть все слова запроса сразу: искать лучше 1-2 ключевыми словами, а не вопросом целиком. Спроси, какие вопросы я задавал бы аватару и кто должен его видеть; посоветуй «Только владелец канала»."
            : "Explain that search_posts finds posts that contain all the query words at once: search with 1-2 keywords, not a whole question. Ask which questions I would put to the avatar and who should see it; suggest «Только владелец канала» (channel owner only).",
        ]
      : []),
    ...(settings
      ? [
          ru ? "Спроси, чего я хочу добиться, и предложи значения настроек на день запуска." : "Ask what I want to achieve and propose setting values for launch day.",
          ru ? "Проверь их тулом draft_extension_settings и покажи JSON: сохраню его, пока расширение не вышло." : "Check them with draft_extension_settings and show the JSON: I will keep it until the extension launches.",
        ]
      : []),
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const more = doc
    ? ru
      ? `План сборки и задачи для контрибьюторов: ${SITE_DOC(doc.slug)}`
      : `Build plan and contributor tasks: ${SITE_DOC(doc.slug)}`
    : ru
      ? `Если MCP недоступен, описание есть на странице: ${PUBLIC_SITE_URL}/#/ext/${ext.id}`
      : `If MCP is unavailable, the description is on the page: ${PUBLIC_SITE_URL}/#/ext/${ext.id}`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), more].join("\n")
}

/**
 * "Set up with your AI chat" for the core extensions (sitemap, llms-txt, ads-erid): always on and
 * without settings, so the chat explains what the extension does for this blog, says there is no
 * switch (the «Основа» label), and shows how to check it: the blog's files, or for ads-erid the
 * «Посты» section of the dashboard.
 */
function coreSetupPrompt(ru: boolean, tool: AgentTool, args: string, id: string, channel: string, blog: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги разобраться с расширением SeoMeow «${name}» (${id}) для моего блога, канал ${channel || "(спроси у меня)"}.`
    : `Help me understand the SeoMeow extension "${name}" (${id}) for my blog, channel ${channel || "(ask me)"}.`
  const check =
    id === "sitemap"
      ? ru
        ? `Открой ${blog}/sitemap.xml, ${blog}/sitemap-archive.xml и ${blog}/robots.txt и скажи, сколько постов в картах и есть ли обе ссылки в robots.txt.`
        : `Open ${blog}/sitemap.xml, ${blog}/sitemap-archive.xml and ${blog}/robots.txt and tell me how many posts the sitemaps list and whether robots.txt names both.`
      : id === "llms-txt"
        ? ru
          ? `Открой ${blog}/llms.txt и скажи, верно ли описан канал и какие посты в нём есть. Если описание неточное, подскажи, как поправить описание канала в Telegram.`
          : `Open ${blog}/llms.txt and tell me whether the channel is described right and which posts it lists. If the description is off, tell me how to fix the channel description in Telegram.`
        : ru
          ? `Объясни, как найти скрытые рекламные посты: кабинет (${dashboard.replace(/\/extensions$/, "")}), раздел «Посты и аналитика», колонки «Виден» и «Модерация».`
          : `Explain how to find the hidden ad posts: the dashboard (${dashboard.replace(/\/extensions$/, "")}), the “Posts and analytics” section, the “Visible” and “Moderation” columns.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи простыми словами, что расширение делает для блога и читателей.` : `Call get_extension_setup (${args}) and explain in plain words what the extension does for the blog and its readers.`,
    ru
      ? `Скажи, что это основа: оно работает для каждого блога, настроек и переключателя нет, в кабинете (${dashboard}) у него метка «Основа, всегда включено».`
      : `Say it is core: it works for every blog, has no settings and no switch, and the dashboard (${dashboard}) shows the “Core, always on” label.`,
    check,
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/${id}`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/${id}`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for embed: the chat agrees on the number of posts and the theme, has
 * the owner turn the extension on with those settings, gives the code (embed_snippet) and walks the
 * owner through pasting it into their site builder.
 */
function embedSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги поставить ленту моего канала на мой сайт: расширение SeoMeow «${name}» (embed), канал ${channel || "(спроси у меня)"}.`
    : `Help me put my channel's feed on my website: the SeoMeow extension "${name}" (embed), channel ${channel || "(ask me)"}.`
  const snippetArgs = channel ? `channel "${channel}", limit, theme` : "channel, limit, theme"
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи шаги простыми словами.` : `Call get_extension_setup (${args}) and explain the steps in plain words.`,
    ru
      ? "Спроси, сколько постов показывать (1-20), какую тему (как на устройстве, светлая, тёмная) и на чём сделан мой сайт (Tilda, WordPress, другое)."
      : "Ask how many posts to show (1-20), which theme (follows the device, light, dark) and what my site is built with (Tilda, WordPress, other).",
    ru ? "Проверь limit и theme тулом draft_extension_settings." : "Check limit and theme with draft_extension_settings.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) включить расширение и сохранить эти настройки.`
      : `Tell me where in the dashboard (${dashboard}) to turn the extension on and save these settings.`,
    ru ? `Дай код тулом embed_snippet (${snippetArgs}).` : `Give me the code with embed_snippet (${snippetArgs}).`,
    ru
      ? "По шагам объясни, куда вставить код в моём конструкторе: Tilda - блок T123 «HTML-код», WordPress - блок «Произвольный HTML», другой - блок «HTML» или «Код». Потом опубликовать страницу."
      : "Walk me through pasting the code into my builder: Tilda - block T123 “HTML code”, WordPress - the “Custom HTML” block, others - an “HTML” or “Code” block. Then publish the page.",
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/embed`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/embed`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for rss: the chat agrees on the number of posts and full text or the
 * opening, has the owner turn the extension on with those settings, gives the feed address and
 * says where to paste it (a reader, a Telegram RSS bot, a newsletter service).
 */
function rssSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, blog: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги подключить ленту RSS моего блога: расширение SeoMeow «${name}» (rss), канал ${channel || "(спроси у меня)"}.`
    : `Help me set up my blog's RSS feed: the SeoMeow extension "${name}" (rss), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи шаги простыми словами.` : `Call get_extension_setup (${args}) and explain the steps in plain words.`,
    ru
      ? "Спроси, сколько последних постов держать в ленте (1-50) и давать полный текст или только начало поста со ссылкой на блог."
      : "Ask how many latest posts the feed keeps (1-50) and whether it carries the full text or just the opening with a link to the blog.",
    ru ? "Проверь limit и full_content тулом draft_extension_settings." : "Check limit and full_content with draft_extension_settings.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) включить расширение «RSS» и сохранить эти настройки.`
      : `Tell me where in the dashboard (${dashboard}) to turn on the "RSS" extension and save these settings.`,
    ru ? `Дай адрес ленты: ${blog}/rss.` : `Give me the feed address: ${blog}/rss.`,
    ru
      ? "Объясни, куда его вставить: RSS-читалка (Feedly, Inoreader), Telegram-бот для RSS или сервис рассылок с RSS (Mailchimp)."
      : "Explain where to paste it: a feed reader (Feedly, Inoreader), a Telegram RSS bot or a newsletter service with RSS (Mailchimp).",
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/rss`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/rss`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for indexnow: on by default, so the chat explains what it does,
 * whether to keep it, where the switch will be (beta: turning it off works only after the
 * dashboard's extensions launch), what off means for search, and how to check the blog's sitemap.
 */
function indexnowSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, blog: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги разобраться с быстрой индексацией моего блога: расширение SeoMeow «${name}» (indexnow), канал ${channel || "(спроси у меня)"}.`
    : `Help me understand my blog's fast indexing: the SeoMeow extension "${name}" (indexnow), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи простыми словами, что делает расширение.` : `Call get_extension_setup (${args}) and explain in plain words what the extension does.`,
    ru
      ? "Скажи, что оно включено по умолчанию и настроек у него нет. Спроси, нужно ли моему блогу быть в поиске; выключать стоит, только если блог тестовый или закрытый."
      : "Say it is on by default and has no settings. Ask whether my blog should be in search; turning it off makes sense only for a test or private blog.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) будет переключатель «IndexNow». Предупреди: это бета, выключение заработает после запуска расширений в кабинете, а пока IndexNow работает для всех блогов.`
      : `Tell me where in the dashboard (${dashboard}) the "IndexNow" switch will be. Warn me: it is beta, turning it off starts working once extensions launch in the dashboard; until then IndexNow works for every blog.`,
    ru
      ? "Объясни, что значит выключение: карта сайта работает, новые посты найдутся позже, задним числом ничего не отправляется, уже отправленное остаётся у поисковиков."
      : "Explain what off means: the sitemap keeps working, new posts are found later, nothing is sent afterwards, what was sent stays with the engines.",
    ru ? `Покажи, как проверить, что посты есть в карте сайта: ${blog}/sitemap.xml.` : `Show how to check the posts are in the sitemap: ${blog}/sitemap.xml.`,
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/indexnow`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/indexnow`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for youtube-transcript: on by default and without settings, so the
 * chat explains what it does, checks a post with a video through get_post, says where the switch
 * will be (beta: turning it off works only after the dashboard's extensions launch), and what off
 * means (hidden, not deleted, back when it is on again).
 */
function youtubeTranscriptSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги разобраться с расшифровками видео в моём блоге: расширение SeoMeow «${name}» (youtube-transcript), канал ${channel || "(спроси у меня)"}.`
    : `Help me understand the video transcripts on my blog: the SeoMeow extension "${name}" (youtube-transcript), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи простыми словами, что делает расширение.` : `Call get_extension_setup (${args}) and explain in plain words what the extension does.`,
    ru
      ? "Скажи, что оно включено по умолчанию и настроек у него нет. Расшифровка берётся из субтитров YouTube: у видео без субтитров её не будет."
      : "Say it is on by default and has no settings. The transcript comes from the YouTube subtitles: a video without subtitles gets none.",
    ru
      ? "Найди мой последний пост со ссылкой на YouTube (list_posts, затем get_post) и покажи начало расшифровки или скажи, что её пока нет."
      : "Find my latest post with a YouTube link (list_posts, then get_post) and show the start of its transcript, or say there is none yet.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) будет переключатель «${name}». Предупреди: это бета, выключение заработает после запуска расширений в кабинете, а пока расшифровка работает для всех блогов.`
      : `Tell me where in the dashboard (${dashboard}) the "${name}" switch will be. Warn me: it is beta, turning it off starts working once extensions launch in the dashboard; until then transcripts work for every blog.`,
    ru
      ? "Объясни, что значит выключение: новые расшифровки не делаются, готовые скрываются из блога, но не удаляются и возвращаются при включении."
      : "Explain what off means: no new transcripts, the made ones are hidden from the blog but not deleted, and come back when it is on again.",
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/youtube-transcript`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/youtube-transcript`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for ai-alt: on by default and without settings, and making new alt
 * texts is paused in the core. The chat explains what it does, checks which images of the latest
 * posts have an alt text through get_post, says where the switch will be (beta) and what off means
 * (hidden, not deleted, back when it is on again).
 */
function aiAltSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги разобраться с описаниями картинок в моём блоге: расширение SeoMeow «${name}» (ai-alt), канал ${channel || "(спроси у меня)"}.`
    : `Help me understand the image descriptions on my blog: the SeoMeow extension "${name}" (ai-alt), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи простыми словами, что делает расширение и что такое alt.` : `Call get_extension_setup (${args}) and explain in plain words what the extension does and what alt is.`,
    ru
      ? "Скажи, что оно включено по умолчанию и настроек у него нет. Предупреди: создание новых описаний сейчас на паузе, блог показывает только уже готовые, у остальных фото общая подпись «Фотография поста»."
      : "Say it is on by default and has no settings. Warn me: making new descriptions is paused for now, the blog shows only the ones already made, other photos get the plain alt \"Фотография поста\".",
    ru
      ? "Возьми 5 моих последних постов (list_posts, затем get_post у каждого) и покажи, у каких картинок есть описание и какое, а у каких его нет."
      : "Take my 5 latest posts (list_posts, then get_post for each) and show which images have a description and what it says, and which have none.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) будет переключатель «${name}». Предупреди: это бета, выключение заработает после запуска расширений в кабинете.`
      : `Tell me where in the dashboard (${dashboard}) the "${name}" switch will be. Warn me: it is beta, turning it off starts working once extensions launch in the dashboard.`,
    ru
      ? "Объясни, что значит выключение: описания скрываются из блога, но не удаляются и возвращаются при включении."
      : "Explain what off means: the descriptions are hidden from the blog but not deleted, and come back when it is on again.",
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/ai-alt`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/ai-alt`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for insights: on by default (the digest goes to every owner), three
 * settings. The chat asks how often the owner wants the report and whether they want the hints and
 * the "What to do next" block, checks the JSON with draft_extension_settings, says where the card
 * with the next date is, that /digest off in the bot wins, and that off deletes nothing.
 */
function insightsSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги настроить отчёт о моём блоге: расширение SeoMeow «${name}» (insights), канал ${channel || "(спроси у меня)"}.`
    : `Help me set up the report about my blog: the SeoMeow extension "${name}" (insights), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru
      ? `Вызови get_extension_setup (${args}) и перескажи простыми словами, что будет в отчёте и куда он приходит.`
      : `Call get_extension_setup (${args}) and explain in plain words what the report contains and where it arrives.`,
    ru
      ? "Скажи, что расширение включено по умолчанию и отчёт приходит раз в два месяца. Спроси, как часто я хочу его получать (раз в два месяца, раз в месяц или не присылать), нужны ли подсказки в аналитике кабинета и блок «Что сделать дальше»."
      : "Say it is on by default and the report comes every two months. Ask how often I want it (every two months, monthly or off), and whether I want the hints in the dashboard analytics and the \"What to do next\" block.",
    ru ? "Проверь ответ тулом draft_extension_settings и покажи готовый JSON." : "Check the answer with draft_extension_settings and show the final JSON.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) карточка «${name}»: там дата следующего отчёта и «Настройки». Предупреди: это бета, рассылка и переключатель заработают после запуска.`
      : `Tell me where in the dashboard (${dashboard}) the "${name}" card is: it shows the next report date and "Settings". Warn me: it is beta, the report and the switch start working after launch.`,
    ru
      ? "Объясни, что в боте есть /digest off и /digest on и что команда в боте главнее кабинета."
      : "Explain that the bot has /digest off and /digest on, and that the bot command wins over the dashboard.",
    ru
      ? "Объясни, что выключение ничего не удаляет: при включении частота и настройки вернутся."
      : "Explain that turning it off deletes nothing: when it is on again, the frequency and settings come back.",
    ru ? "Сам ничего не меняй: MCP пока только читает." : "Change nothing yourself: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/insights`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/insights`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for max-export: no settings, a one-time transfer through the MAX bot.
 * The chat explains the steps, that it is one-time (new posts do not follow), what is not
 * transferred, where the card and the button are (beta: the button is "soon"), how to add the bot
 * as an administrator in MAX, and that turning it off deletes nothing in MAX.
 */
function maxExportSetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги перенести историю моего Telegram-канала в MAX: расширение SeoMeow «${name}» (max-export), канал ${channel || "(спроси у меня)"}.`
    : `Help me transfer my Telegram channel's history to MAX: the SeoMeow extension "${name}" (max-export), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи шаги простыми словами.` : `Call get_extension_setup (${args}) and explain the steps in plain words.`,
    ru
      ? "Скажи, что это разовый перенос: новые посты в MAX сами не попадут. Опросы и стикеры не переносятся, текст таких сообщений переносится."
      : "Say it is a one-time transfer: new posts will not go to MAX on their own. Polls and stickers are not transferred, the text of such messages is.",
    ru
      ? `Скажи, где в кабинете (${dashboard}) карточка «${name}»: включить расширение и нажать «Открыть бота в MAX». Предупреди: это бета, пока кнопка неактивна с пометкой «скоро».`
      : `Tell me where in the dashboard (${dashboard}) the "${name}" card is: turn the extension on and press "Open the bot in MAX". Warn me: it is beta, for now the button is disabled and marked "soon".`,
    ru
      ? "Объясни по шагам, как в MAX добавить бота администратором в мой канал и выбрать этот канал в чате с ботом."
      : "Explain step by step how to add the bot as an administrator to my MAX channel and pick that channel in the chat with the bot.",
    ru
      ? "Объясни, что выключение ничего не удаляет: перенесённые посты остаются в MAX, а уже начатый перенос дойдёт до конца."
      : "Explain that turning it off deletes nothing: transferred posts stay in MAX, and a transfer already running finishes.",
    ru ? "Сам ничего не меняй и никому не пиши: MCP пока только читает." : "Change nothing yourself and message no one: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/max-export`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/max-export`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}

/**
 * "Set up with your AI chat" for is-ai-ready: no settings, the audit runs in a separate SeoMeow
 * tool. The chat says where the card and its button are (beta: until then, the audit by its own
 * link with the blog's address), explains the report in plain words, separates what the owner can
 * fix from what the SeoMeow core already does, promises no ranking, and says that off only removes
 * the button.
 */
function isAiReadySetupPrompt(ru: boolean, tool: AgentTool, args: string, channel: string, blog: string, dashboard: string, name: string): string {
  const head = ru
    ? `Помоги проверить, готов ли мой блог SeoMeow к ИИ-поиску: расширение «${name}» (is-ai-ready), канал ${channel || "(спроси у меня)"}.`
    : `Help me check whether my SeoMeow blog is ready for AI search: the extension "${name}" (is-ai-ready), channel ${channel || "(ask me)"}.`
  const steps = [
    ru ? `Подключи MCP SeoMeow: ${MCP_COMMANDS[tool]}` : `Connect the SeoMeow MCP: ${MCP_COMMANDS[tool]}`,
    ru ? `Вызови get_extension_setup (${args}) и перескажи шаги простыми словами.` : `Call get_extension_setup (${args}) and explain the steps in plain words.`,
    ru
      ? `Скажи, где в кабинете (${dashboard}) карточка «${name}»: включить расширение и нажать «Проверить блог». Предупреди: это бета, пока кнопки нет - открой ${IS_AI_READY_URL} и введи адрес ${blog}.`
      : `Tell me where in the dashboard (${dashboard}) the "${name}" card is: turn the extension on and press "Проверить блог" (check the blog). Warn me: it is beta, until the button is there open ${IS_AI_READY_URL} and enter ${blog}.`,
    ru
      ? "Когда я пришлю отчёт или его пункты, объясни простыми словами, что поправить в постах и описании канала, а что SeoMeow уже делает сам (robots.txt, sitemap, llms.txt)."
      : "When I send the report or its items, explain in plain words what to fix in the posts and the channel description, and what SeoMeow already does on its own (robots.txt, sitemap, llms.txt).",
    ru
      ? "Не обещай место в поиске или в ответах ИИ: оценка - это проверка признаков страницы. Фразы про выдачу на странице проверки - реклама GolOps, а не результат проверки."
      : "Promise no position in search or in AI answers: the score checks signals on the page. Lines about search results on the audit page are GolOps marketing, not the audit's result.",
    ru
      ? "Объясни, что выключение убирает только кнопку из кабинета, на блоге ничего не меняется."
      : "Explain that turning it off only removes the button from the dashboard, nothing changes on the blog.",
    ru ? "Сам ничего не меняй и не запускай проверку за меня: MCP пока только читает." : "Change nothing yourself and do not run the audit for me: MCP is read-only for now.",
  ]
  const fallback = ru
    ? `Если MCP недоступен, шаги есть на странице: ${PUBLIC_SITE_URL}/#/ext/is-ai-ready`
    : `If MCP is unavailable, the steps are on the page: ${PUBLIC_SITE_URL}/#/ext/is-ai-ready`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), fallback].join("\n")
}
