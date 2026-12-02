import { channelBaseUrl, type ExtensionManifest } from "@seomeow/sdk"
import { CONNECT_CHANNEL, displayName, guideFor, isCoreExtension } from "./guides.js"
import { CONNECT_URL, DASHBOARD_EXTENSIONS_PATH, IS_AI_READY_URL, PUBLIC_SITE_URL } from "./config.js"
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


// ---------- "Connect": the prompt a channel author pastes into an ordinary AI chat ----------

/**
 * Longest prompt the connect block shows. It carries the extension's steps, note and settings, so it
 * is longer than the developer prompt; the page folds it to a few lines.
 */
export const SETUP_PROMPT_MAX_LINES = 40

/** Where an author without a blog connects the channel: the SeoMeow bot, as the header button does. */
const BOT_URL = CONNECT_URL

type Pair = readonly [ru: string, en: string]

interface SetupContext {
  ru: boolean
  lang: Lang
  ext: ExtensionManifest
  name: string
  /** The channel as typed, for the MCP arguments; "" when not given. */
  channel: string
  /** https://<sub>.seomeow.com, or the https://<канал>.seomeow.com placeholder. */
  blog: string
  dashboard: string
  settings: boolean
}

/** What one extension adds to the prompt: the goal in the author's words and what the chat should ask or explain. */
interface SetupBranch {
  goal: Pair
  talk: Pair[]
  /** One more MCP line for chats that have the SeoMeow MCP (Claude Code, Cursor). */
  mcp?: Pair
  honesty?: Pair
  finale?: Pair
}

/** "@name" for a plain Telegram username, the text as typed otherwise (a t.me link, a blog address). */
function channelHandle(channel: string): string {
  return /^@?[A-Za-z0-9_]{3,32}$/.test(channel) ? `@${channel.replace(/^@/, "")}` : channel
}

/** The blog address in guide texts: <канал>.seomeow.com becomes the real one when the channel is known. */
function withBlog(text: string, blog: string): string {
  if (blog.includes("<")) return text
  const host = blog.replace(/^https:\/\//, "")
  return text.replace(/https:\/\/<(?:канал|channel)>\.seomeow\.com/g, blog).replace(/<(?:канал|channel)>\.seomeow\.com/g, host)
}

type JsonNode = Record<string, unknown>

function node(value: unknown): JsonNode {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonNode) : {}
}

function title(n: JsonNode, lang: Lang): string {
  const en = node(n["x-en"])
  const value = lang === "en" && typeof en.title === "string" ? en.title : n.title
  return typeof value === "string" ? value : ""
}

function optionList(n: JsonNode): JsonNode[] {
  if (Array.isArray(n.oneOf)) return n.oneOf.map(node)
  if (Array.isArray(n.enum)) return n.enum.map((v) => ({ const: v }))
  return []
}

function optionTitle(options: JsonNode[], value: unknown, lang: Lang): string {
  const found = options.find((o) => o.const === value)
  return (found && title(found, lang)) || String(value)
}

/** One line per setting: its name, the choices and the default, from the manifest's JSON Schema. */
export function settingsLines(ext: ExtensionManifest, lang: Lang): string[] {
  const ru = lang === "ru"
  const yes = ru ? "да" : "yes"
  const no = ru ? "нет" : "no"
  const byDefault = ru ? "по умолчанию" : "default"
  return Object.entries(node(ext.settings?.properties)).map(([key, raw]) => {
    const n = node(raw)
    const label = title(n, lang) || key
    const items = node(n.items)
    let choices = ""
    let def = ""
    if (n.type === "array" && optionList(items).length) {
      const options = optionList(items)
      choices = `${ru ? "можно несколько" : "several allowed"}: ${options.map((o) => title(o, lang) || String(o.const)).join(", ")}`
      if (Array.isArray(n.default)) def = n.default.map((v) => optionTitle(options, v, lang)).join(", ")
    } else if (optionList(n).length) {
      const options = optionList(n)
      choices = options.map((o) => title(o, lang) || String(o.const)).join(" / ")
      if (n.default !== undefined) def = optionTitle(options, n.default, lang)
    } else if (n.type === "boolean") {
      choices = `${yes} / ${no}`
      if (typeof n.default === "boolean") def = n.default ? yes : no
    } else if (n.type === "integer" || n.type === "number") {
      const range = typeof n.minimum === "number" && typeof n.maximum === "number" ? ` ${ru ? "от" : "from"} ${n.minimum} ${ru ? "до" : "to"} ${n.maximum}` : ""
      choices = `${ru ? "число" : "a number"}${range}`
      if (typeof n.default === "number") def = String(n.default)
    } else if (n.type === "object") {
      choices = Object.entries(node(n.properties)).map(([k, v]) => title(node(v), lang) || k).join(", ")
    } else if (n.type === "array") {
      choices = ru ? "список" : "a list"
    } else {
      const example = Array.isArray(n.examples) && n.examples.length ? `, ${ru ? "например" : "e.g."} ${String(n.examples[0])}` : ""
      choices = `${ru ? "текст" : "text"}${example}`
      if (typeof n.default === "string" && n.default) def = n.default
    }
    return `- ${label}: ${choices}${def ? ` (${byDefault}: ${def})` : ""}`
  })
}

/** Steps from the extension's page, without the generic "connect your channel" step. */
function guideSteps(ctx: SetupContext): string[] {
  const connect = CONNECT_CHANNEL[ctx.lang]
  return guideFor(ctx.ext)
    .steps.map((s) => s[ctx.lang])
    .filter((s) => s !== connect)
    .map((s) => withBlog(s, ctx.blog))
}

/**
 * The prompt of the connect block. A channel author pastes it into an ordinary AI chat (ChatGPT,
 * Claude on the web), where no MCP can be connected, so it carries everything itself: who is asking
 * and why, the steps, the note, the settings with their defaults, the dashboard and page links, what
 * to ask or explain for this extension, that the chat changes nothing itself, and what the last
 * message must say. Chats with the SeoMeow MCP get an optional line at the end.
 */
export function setupPrompt(lang: Lang, tool: AgentTool, ext: ExtensionManifest, channel = ""): string {
  const ru = lang === "ru"
  const pick = (pair: Pair) => (ru ? pair[0] : pair[1])
  const ch = channel.trim()
  let blog = `https://<${ru ? "канал" : "channel"}>.seomeow.com`
  let known = false
  try {
    if (ch) {
      blog = channelBaseUrl(ch)
      known = true
    }
  } catch {
    // Not a channel name: keep the placeholder; the chat asks.
  }
  const ctx: SetupContext = {
    ru,
    lang,
    ext,
    name: displayName(ext, lang),
    channel: ch,
    blog,
    dashboard: `${blog}${DASHBOARD_EXTENSIONS_PATH}`,
    settings: Boolean(ext.settings && Object.keys(ext.settings.properties ?? {}).length > 0),
  }
  const guide = guideFor(ext)
  const core = isCoreExtension(ext.id)
  const planned = !core && ext.status === "planned"
  const branch = setupBranch(ctx, core, planned)

  const who = known
    ? ru
      ? `Я веду Telegram-канал ${channelHandle(ch)} и блог на SeoMeow: ${blog}.`
      : `I run the Telegram channel ${channelHandle(ch)} and a blog on SeoMeow: ${blog}.`
    : ru
      ? "Я веду Telegram-канал и блог на SeoMeow."
      : "I run a Telegram channel and a blog on SeoMeow."
  const want = core || guide.mode === "auto"
    ? ru ? `Хочу разобраться с расширением «${ctx.name}»` : `I want to understand the "${ctx.name}" extension`
    : planned
      ? ru ? `Хочу подготовиться к расширению «${ctx.name}»` : `I want to get ready for the "${ctx.name}" extension`
      : ru ? `Хочу подключить расширение «${ctx.name}»` : `I want to connect the "${ctx.name}" extension`
  const lead = ru
    ? "Объясни простыми словами и веди меня по шагам, по одному за раз."
    : "Explain it in plain words and walk me through it one step at a time."

  const lines: string[] = [`${who} ${want}: ${pick(branch.goal)}. ${lead}`]
  if (!known) lines.push(ru ? `Адрес блога: ${blog}, имя канала спроси у меня.` : `Blog address: ${blog}; ask me for the channel name.`)
  lines.push("")
  const steps = guideSteps(ctx)
  if (steps.length) {
    lines.push(ru ? `Шаги со страницы расширения (статус: ${STATUS_LABEL.ru[ext.status]}):` : `Steps from the extension's page (status: ${STATUS_LABEL.en[ext.status]}):`)
    steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`))
  }
  if (guide.note) lines.push(`${ru ? "Важно" : "Note"}: ${withBlog(guide.note[lang], blog)}`)
  if (ctx.settings) {
    lines.push(
      planned
        ? ru ? "Настройки, которые появятся после запуска:" : "Settings it will have after launch:"
        : ru ? "Настройки (кабинет, карточка расширения, «Настройки»):" : "Settings (dashboard, the extension's card, «Настройки»):",
    )
    lines.push(...settingsLines(ext, lang))
  }
  lines.push(
    ru
      ? `Кабинет: ${ctx.dashboard}. Страница расширения: ${PUBLIC_SITE_URL}/#/ext/${ext.id}. Если блога ещё нет, канал подключается в боте ${BOT_URL}.`
      : `Dashboard: ${ctx.dashboard}. Extension page: ${PUBLIC_SITE_URL}/#/ext/${ext.id}. No blog yet? The channel is connected in the bot ${BOT_URL}.`,
  )
  const doc = extensionDoc(ext.id)
  if (planned && doc) lines.push(ru ? `План сборки и задачи для контрибьюторов: ${SITE_DOC(doc.slug)}` : `Build plan and contributor tasks: ${SITE_DOC(doc.slug)}`)
  lines.push("", ru ? "Что сделать в разговоре:" : "In our conversation:")
  lines.push(...branch.talk.map((t) => `- ${pick(t)}`))
  lines.push(
    pick(branch.honesty ?? ["Ты ничего не меняешь на канале сам: включаю и сохраняю я, в кабинете.", "You change nothing on the channel yourself: I turn it on and save it in the dashboard."]),
  )
  lines.push(
    pick(
      branch.finale ??
        (planned
          ? ["В конце скажи мне одним сообщением: что подготовить сейчас и какие значения выбрать в день запуска.", "At the end, tell me in one message: what to prepare now and which values to pick on launch day."]
          : ctx.settings
            ? ["В конце скажи мне одним сообщением: что нажать в кабинете, какие значения выбрать, как проверить на блоге.", "At the end, tell me in one message: what to press in the dashboard, which values to pick, how to check it on the blog."]
            : ["В конце скажи мне одним сообщением: что нажать в кабинете и как проверить, что всё работает.", "At the end, tell me in one message: what to press in the dashboard and how to check that it all works."]),
    ),
  )
  const args = ch ? `id "${ext.id}", channel "${ch}"` : `id "${ext.id}"`
  const draft = ctx.settings ? (ru ? " и проверить настройки через draft_extension_settings" : " and check the settings with draft_extension_settings") : ""
  lines.push(
    "",
    ru
      ? `Если у тебя есть доступ к MCP SeoMeow (Claude Code, Cursor; подключение: ${MCP_COMMANDS[tool]}), можешь сверить шаги через get_extension_setup (${args})${draft}. MCP только читает.`
      : `If you have the SeoMeow MCP (Claude Code, Cursor; to connect: ${MCP_COMMANDS[tool]}), you can check the steps with get_extension_setup (${args})${draft}. MCP is read-only.`,
  )
  if (branch.mcp) lines.push(pick(branch.mcp))
  // Texts from manifests may carry a long dash; the prompt speaks with a plain hyphen.
  return lines.join("\n").replace(/\s[\u2014\u2013]\s/g, " - ")
}

const STATUS_LABEL: Record<Lang, Record<ExtensionManifest["status"], string>> = {
  ru: { stable: "работает", beta: "бета", planned: "в разработке" },
  en: { stable: "live", beta: "beta", planned: "in development" },
}

/** The first clause of the manifest description, lower-cased: the generic goal of an extension. */
function descriptionGoal(ext: ExtensionManifest, lang: Lang): string {
  const first = ext.description[lang].split(/(?<=[.!?])\s|\s-\s|:\s/)[0] ?? ext.description[lang]
  const clean = first.replace(/[.!?]$/, "").trim()
  return clean.charAt(0).toLowerCase() + clean.slice(1)
}

function setupBranch(ctx: SetupContext, core: boolean, planned: boolean): SetupBranch {
  if (core) return coreSetupPrompt(ctx)
  if (planned) return plannedSetupPrompt(ctx)
  switch (ctx.ext.id) {
    case "embed":
      return embedSetupPrompt(ctx)
    case "rss":
      return rssSetupPrompt(ctx)
    case "indexnow":
      return indexnowSetupPrompt(ctx)
    case "youtube-transcript":
      return youtubeTranscriptSetupPrompt(ctx)
    case "ai-alt":
      return aiAltSetupPrompt(ctx)
    case "insights":
      return insightsSetupPrompt(ctx)
    case "max-export":
      return maxExportSetupPrompt(ctx)
    case "is-ai-ready":
      return isAiReadySetupPrompt(ctx)
    case "comments":
      return commentsSetupPrompt(ctx)
    case "site-sync":
      return siteSyncSetupPrompt(ctx)
    case "custom-domain":
      return customDomainSetupPrompt(ctx)
    case "translate":
      return translateSetupPrompt(ctx)
    case "book":
      return bookSetupPrompt(ctx)
    case "avatar":
      return avatarSetupPrompt(ctx)
    case "audio2text":
      return audio2textSetupPrompt(ctx)
  }
  return {
    goal: [descriptionGoal(ctx.ext, "ru"), descriptionGoal(ctx.ext, "en")],
    talk: [
      ...(ctx.settings
        ? [["Спроси, чего я хочу добиться, и предложи значения настроек.", "Ask what I want to achieve and propose setting values."] as const]
        : []),
      [
        `Скажи, где в кабинете (${ctx.dashboard}) включить расширение${ctx.settings ? " и сохранить настройки" : ""}, и как проверить, что оно работает.`,
        `Tell me where in the dashboard (${ctx.dashboard}) to turn it on${ctx.settings ? " and save the settings" : ""}, and how to check it works.`,
      ],
    ],
  }
}

/**
 * Planned: it cannot be turned on yet, so the chat says so plainly and helps prepare: settings as a
 * draft for launch day.
 */
function plannedSetupPrompt(ctx: SetupContext): SetupBranch {
  const { ext, dashboard } = ctx
  const talk: Pair[] = [
    [
      `Скажи прямо: расширение ещё в разработке, в кабинете (${dashboard}) оно в разделе «Скоро» без переключателя, включить его пока нельзя и проверить на блоге нечего.`,
      `Say plainly: the extension is still in development, the dashboard (${dashboard}) lists it under “Скоро” (coming soon) with no switch, it cannot be turned on yet and there is nothing to check on the blog.`,
    ],
  ]
  if (ctx.settings) {
    talk.push([
      "Спроси, чего я хочу добиться, и предложи значения настроек на день запуска: сохраню их у себя, пока расширение не вышло.",
      "Ask what I want to achieve and propose setting values for launch day: I will keep them until the extension launches.",
    ])
  }
  return {
    goal: [descriptionGoal(ext, "ru").replace(/^в разработке$/, "понять, что оно будет делать"), descriptionGoal(ext, "en").replace(/^in development$/, "understand what it will do")],
    talk,
    honesty: ["Ты ничего не меняешь на канале сам: включить расширение пока нельзя никому.", "You change nothing on the channel yourself: nobody can turn the extension on yet."],
  }
}

/**
 * Core (sitemap, llms-txt, ads-erid): always on and without settings. The chat explains what the
 * extension does for this blog, says there is no switch (the «Основа» label), and shows how to check
 * it: the blog's files, or for ads-erid the «Посты» section of the dashboard.
 */
function coreSetupPrompt(ctx: SetupContext): SetupBranch {
  const { ext, blog, dashboard } = ctx
  const id = ext.id
  const check: Pair =
    id === "sitemap"
      ? [
          `Подскажи, как проверить: открыть ${blog}/sitemap.xml, ${blog}/sitemap-archive.xml и ${blog}/robots.txt, посмотреть, сколько постов в картах и есть ли обе ссылки в robots.txt. Если у тебя есть доступ к сети, открой их сам.`,
          `Tell me how to check: open ${blog}/sitemap.xml, ${blog}/sitemap-archive.xml and ${blog}/robots.txt, see how many posts the sitemaps list and whether robots.txt names both. If you have network access, open them yourself.`,
        ]
      : id === "llms-txt"
        ? [
            `Подскажи, как проверить ${blog}/llms.txt: верно ли описан канал и какие посты в нём есть. Если описание неточное, подскажи, как поправить описание канала в Telegram. Если у тебя есть доступ к сети, открой файл сам.`,
            `Tell me how to check ${blog}/llms.txt: whether the channel is described right and which posts it lists. If the description is off, tell me how to fix the channel description in Telegram. If you have network access, open the file yourself.`,
          ]
        : [
            `Объясни, как найти скрытые рекламные посты: кабинет (${dashboard.replace(/\/extensions$/, "")}), раздел «Посты и аналитика», колонки «Виден» и «Модерация».`,
            `Explain how to find the hidden ad posts: the dashboard (${dashboard.replace(/\/extensions$/, "")}), the “Posts and analytics” section, the “Visible” and “Moderation” columns.`,
          ]
  return {
    goal: [descriptionGoal(ext, "ru"), descriptionGoal(ext, "en")],
    talk: [
      ["Перескажи простыми словами, что расширение делает для блога и читателей.", "Explain in plain words what the extension does for the blog and its readers."],
      [
        `Скажи, что это основа: оно работает для каждого блога, настроек и переключателя нет, в кабинете (${dashboard}) у него метка «Основа, всегда включено».`,
        `Say it is core: it works for every blog, has no settings and no switch, and the dashboard (${dashboard}) shows the “Core, always on” label.`,
      ],
      check,
    ],
    honesty: ["Ты ничего не меняешь на канале сам, а включать тут нечего: расширение уже работает.", "You change nothing on the channel yourself, and there is nothing to turn on: the extension already works."],
    finale: ["В конце скажи мне одним сообщением: что уже работает и как проверить это на блоге.", "At the end, tell me in one message: what already works and how to check it on the blog."],
  }
}

/** Embed: the number of posts and the theme, the switch with those settings, the code and the site builder. */
function embedSetupPrompt(ctx: SetupContext): SetupBranch {
  const snippetArgs = ctx.channel ? `channel "${ctx.channel}", limit, theme` : "channel, limit, theme"
  return {
    goal: ["поставить ленту моего канала на мой сайт", "put my channel's feed on my website"],
    talk: [
      [
        "Спроси, сколько постов показывать (1-20), какую тему (как на устройстве, светлая, тёмная) и на чём сделан мой сайт (Tilda, WordPress, другое).",
        "Ask how many posts to show (1-20), which theme (follows the device, light, dark) and what my site is built with (Tilda, WordPress, other).",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) включить расширение, сохранить эти настройки и скопировать код.`,
        `Tell me where in the dashboard (${ctx.dashboard}) to turn the extension on, save these settings and copy the code.`,
      ],
      [
        "По шагам объясни, куда вставить код в моём конструкторе: Tilda - блок T123 «HTML-код», WordPress - блок «Произвольный HTML», другой - блок «HTML» или «Код». Потом опубликовать страницу.",
        "Walk me through pasting the code into my builder: Tilda - block T123 “HTML code”, WordPress - the “Custom HTML” block, others - an “HTML” or “Code” block. Then publish the page.",
      ],
    ],
    mcp: [`С MCP дай код сам тулом embed_snippet (${snippetArgs}).`, `With MCP, give me the code yourself with embed_snippet (${snippetArgs}).`],
  }
}

/** RSS: the number of posts and full text, the switch with those settings, the feed address and where to paste it. */
function rssSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["лента новых постов блога для читалок, Telegram-ботов и рассылок", "a feed of my blog's new posts for readers, Telegram bots and newsletters"],
    talk: [
      [
        "Спроси, сколько последних постов держать в ленте (1-50) и давать полный текст или только начало поста со ссылкой на блог.",
        "Ask how many latest posts the feed keeps (1-50) and whether it carries the full text or just the opening with a link to the blog.",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) включить расширение «RSS» и сохранить эти настройки.`,
        `Tell me where in the dashboard (${ctx.dashboard}) to turn on the "RSS" extension and save these settings.`,
      ],
      [`Дай адрес ленты: ${ctx.blog}/rss.`, `Give me the feed address: ${ctx.blog}/rss.`],
      [
        "Объясни, куда его вставить: RSS-читалка (Feedly, Inoreader), Telegram-бот для RSS или сервис рассылок с RSS (Mailchimp).",
        "Explain where to paste it: a feed reader (Feedly, Inoreader), a Telegram RSS bot or a newsletter service with RSS (Mailchimp).",
      ],
    ],
  }
}

/** IndexNow: on by default; whether to keep it, where the switch will be (beta), what off means, the sitemap. */
function indexnowSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["понять, как мои посты сами попадают в поисковики", "understand how my posts reach search engines on their own"],
    talk: [
      [
        "Скажи, что оно включено по умолчанию и настроек у него нет. Спроси, нужно ли моему блогу быть в поиске; выключать стоит, только если блог тестовый или закрытый.",
        "Say it is on by default and has no settings. Ask whether my blog should be in search; turning it off makes sense only for a test or private blog.",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) будет переключатель «IndexNow». Предупреди: это бета, выключение заработает после запуска расширений в кабинете, а пока IndexNow работает для всех блогов.`,
        `Tell me where in the dashboard (${ctx.dashboard}) the "IndexNow" switch will be. Warn me: it is beta, turning it off starts working once extensions launch in the dashboard; until then IndexNow works for every blog.`,
      ],
      [
        "Объясни, что значит выключение: карта сайта работает, новые посты найдутся позже, задним числом ничего не отправляется, уже отправленное остаётся у поисковиков.",
        "Explain what off means: the sitemap keeps working, new posts are found later, nothing is sent afterwards, what was sent stays with the engines.",
      ],
      [`Покажи, как проверить, что посты есть в карте сайта: ${ctx.blog}/sitemap.xml.`, `Show how to check the posts are in the sitemap: ${ctx.blog}/sitemap.xml.`],
    ],
    honesty: ["Ты ничего не меняешь на канале сам: переключатель, если он понадобится, нажимаю я.", "You change nothing on the channel yourself: I press the switch if it is ever needed."],
  }
}

/** youtube-transcript: on by default; a post with a video, where the switch will be (beta), off hides and does not delete. */
function youtubeTranscriptSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["понять, как под видео YouTube в моём блоге появляется расшифровка", "understand how a transcript appears under YouTube videos on my blog"],
    talk: [
      [
        "Скажи, что оно включено по умолчанию и настроек у него нет. Расшифровка берётся из субтитров YouTube: у видео без субтитров её не будет.",
        "Say it is on by default and has no settings. The transcript comes from the YouTube subtitles: a video without subtitles gets none.",
      ],
      [
        "Попроси у меня ссылку на мой последний пост с видео YouTube в блоге и объясни, где под видео искать блок «Полный транскрипт видео».",
        "Ask me for the link to my latest blog post with a YouTube video and explain where under the video to find the «Полный транскрипт видео» block.",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) будет переключатель «${ctx.name}». Предупреди: это бета, выключение заработает после запуска расширений в кабинете, а пока расшифровка работает для всех блогов.`,
        `Tell me where in the dashboard (${ctx.dashboard}) the "${ctx.name}" switch will be. Warn me: it is beta, turning it off starts working once extensions launch in the dashboard; until then transcripts work for every blog.`,
      ],
      [
        "Объясни, что значит выключение: новые расшифровки не делаются, готовые скрываются из блога, но не удаляются и возвращаются при включении.",
        "Explain what off means: no new transcripts, the made ones are hidden from the blog but not deleted, and come back when it is on again.",
      ],
    ],
    mcp: [
      "С MCP найди мой последний пост со ссылкой на YouTube (list_posts, затем get_post) и покажи начало расшифровки или скажи, что её пока нет.",
      "With MCP, find my latest post with a YouTube link (list_posts, then get_post) and show the start of its transcript, or say there is none yet.",
    ],
    honesty: ["Ты ничего не меняешь на канале сам: переключатель, если он понадобится, нажимаю я.", "You change nothing on the channel yourself: I press the switch if it is ever needed."],
  }
}

/** ai-alt: on by default, new alt texts paused; the latest posts' images, the switch (beta), off hides and does not delete. */
function aiAltSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["понять, что такое описания картинок (alt) в моём блоге и откуда они берутся", "understand what image descriptions (alt) on my blog are and where they come from"],
    talk: [
      [
        "Объясни простыми словами, что такое alt и кому он нужен. Скажи, что расширение включено по умолчанию и настроек у него нет. Предупреди: создание новых описаний сейчас на паузе, блог показывает только уже готовые, у остальных фото общая подпись «Фотография поста».",
        "Explain in plain words what alt is and who needs it. Say it is on by default and has no settings. Warn me: making new descriptions is paused for now, the blog shows only the ones already made, other photos get the plain alt \"Фотография поста\".",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) будет переключатель «${ctx.name}». Предупреди: это бета, выключение заработает после запуска расширений в кабинете.`,
        `Tell me where in the dashboard (${ctx.dashboard}) the "${ctx.name}" switch will be. Warn me: it is beta, turning it off starts working once extensions launch in the dashboard.`,
      ],
      [
        "Объясни, что значит выключение: описания скрываются из блога, но не удаляются и возвращаются при включении.",
        "Explain what off means: the descriptions are hidden from the blog but not deleted, and come back when it is on again.",
      ],
    ],
    mcp: [
      "С MCP возьми 5 моих последних постов (list_posts, затем get_post у каждого) и покажи, у каких картинок есть описание и какое, а у каких его нет.",
      "With MCP, take my 5 latest posts (list_posts, then get_post for each) and show which images have a description and what it says, and which have none.",
    ],
    honesty: ["Ты ничего не меняешь на канале сам: переключатель, если он понадобится, нажимаю я.", "You change nothing on the channel yourself: I press the switch if it is ever needed."],
  }
}

/** insights: on by default, three settings; the frequency, the card with the next date, /digest off wins, off deletes nothing. */
function insightsSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["настроить отчёт о моём блоге", "set up the report about my blog"],
    talk: [
      ["Перескажи простыми словами, что будет в отчёте и куда он приходит.", "Explain in plain words what the report contains and where it arrives."],
      [
        "Скажи, что расширение включено по умолчанию и отчёт приходит раз в два месяца. Спроси, как часто я хочу его получать (раз в два месяца, раз в месяц или не присылать), нужны ли подсказки в аналитике кабинета и блок «Что сделать дальше».",
        "Say it is on by default and the report comes every two months. Ask how often I want it (every two months, monthly or off), and whether I want the hints in the dashboard analytics and the \"What to do next\" block.",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) карточка «${ctx.name}»: там дата следующего отчёта и «Настройки». Предупреди: это бета, рассылка и переключатель заработают после запуска.`,
        `Tell me where in the dashboard (${ctx.dashboard}) the "${ctx.name}" card is: it shows the next report date and "Settings". Warn me: it is beta, the report and the switch start working after launch.`,
      ],
      [
        "Объясни, что в боте есть /digest off и /digest on и что команда в боте главнее кабинета. Объясни, что выключение ничего не удаляет: при включении частота и настройки вернутся.",
        "Explain that the bot has /digest off and /digest on, and that the bot command wins over the dashboard. Explain that turning it off deletes nothing: when it is on again, the frequency and settings come back.",
      ],
    ],
  }
}

/** max-export: a one-time transfer through the MAX bot; the card and the "скоро" button, the admin step, off deletes nothing. */
function maxExportSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["перенести историю моего Telegram-канала в MAX", "transfer my Telegram channel's history to MAX"],
    talk: [
      [
        "Скажи, что это разовый перенос: новые посты в MAX сами не попадут. Опросы и стикеры не переносятся, текст таких сообщений переносится.",
        "Say it is a one-time transfer: new posts will not go to MAX on their own. Polls and stickers are not transferred, the text of such messages is.",
      ],
      [
        `Скажи, где в кабинете (${ctx.dashboard}) карточка «${ctx.name}»: включить расширение и нажать «Открыть бота в MAX». Предупреди: это бета, пока кнопка неактивна с пометкой «скоро».`,
        `Tell me where in the dashboard (${ctx.dashboard}) the "${ctx.name}" card is: turn the extension on and press "Open the bot in MAX". Warn me: it is beta, for now the button is disabled and marked "soon".`,
      ],
      [
        "Объясни по шагам, как в MAX добавить бота администратором в мой канал и выбрать этот канал в чате с ботом.",
        "Explain step by step how to add the bot as an administrator to my MAX channel and pick that channel in the chat with the bot.",
      ],
      [
        "Объясни, что выключение ничего не удаляет: перенесённые посты остаются в MAX, а уже начатый перенос дойдёт до конца.",
        "Explain that turning it off deletes nothing: transferred posts stay in MAX, and a transfer already running finishes.",
      ],
    ],
    honesty: [
      "Ты ничего не меняешь на канале сам и никому не пишешь: включаю расширение и запускаю перенос я.",
      "You change nothing on the channel yourself and message no one: I turn the extension on and start the transfer.",
    ],
  }
}

/** site-sync (beta): a receiver on the site, the open delivery service with the same secret, the domain check, keep until the blog applies canonical. */
function siteSyncSetupPrompt(ctx: SetupContext): SetupBranch {
  const { blog, dashboard } = ctx
  return {
    goal: ["получать каждый новый и изменённый пост целиком на свой сайт", "get every new and edited post in full on my own site"],
    talk: [
      [
        `Спроси, на чём мой сайт (WordPress, Next.js, свой сервер), и дай приёмник из открытого репозитория extensions/site-sync/receivers: плагин WordPress, маршрут Next.js или receiver.mjs. Спроси, какой адрес будет у страницы поста.`,
        `Ask what my site runs on (WordPress, Next.js, my own server) and give me the receiver from the open repository extensions/site-sync/receivers: the WordPress plugin, the Next.js route or receiver.mjs. Ask what address a post page will have.`,
      ],
      [
        `Проведи по запуску сервиса доставки (ключ не нужен): npm run enable, webhook_url, тот же секрет в приёмнике (npm run cli -- secret --show), затем npm run sync. Он читает открытый API блога (${blog}/api/v1/posts и /api/v1/posts/{slug}); команды и устройство: ${SITE_DOC("extension-site-sync")}.`,
        `Walk me through running the delivery service (no key needed): npm run enable, webhook_url, the same secret in the receiver (npm run cli -- secret --show), then npm run sync. It reads the blog's open API (${blog}/api/v1/posts and /api/v1/posts/{slug}); commands and design: ${SITE_DOC("extension-site-sync")}.`,
      ],
      [
        `Объясни подтверждение домена: TXT-запись в DNS или мета-тег на главной (npm run cli -- verify token, потом verify check). Посоветуй keep: canonical и редирект блог пока не применяет, а в кабинете (${dashboard}) переключателя нет до включения командой.`,
        `Explain the domain check: a DNS TXT record or a meta tag on the home page (npm run cli -- verify token, then verify check). Suggest keep: the blog does not apply canonical and redirect yet, and the dashboard (${dashboard}) has no switch until the team turns it on.`,
      ],
    ],
    mcp: ["С MCP покажи пару постов через list_posts и get_post: так же их получит сайт.", "With MCP, show a couple of posts with list_posts and get_post: the site gets them the same way."],
    honesty: [
      "Ты ничего не меняешь на канале сам, не правишь сайт и DNS и никому не пишешь: приёмник ставлю и сервис запускаю я.",
      "You change nothing on the channel yourself, edit no site or DNS and message no one: I install the receiver and run the service.",
    ],
    finale: ["В конце скажи мне одним сообщением: какой приёмник поставить, какие команды запустить и как проверить, что пост пришёл на сайт (npm run cli -- deliveries).", "At the end, tell me in one message: which receiver to install, which commands to run and how to check the post reached the site (npm run cli -- deliveries)."],
  }
}

/** translate (beta): languages and glossary, the open service builds the pages (demo without a key), the blog's /<lang>/ after the team. */
function translateSetupPrompt(ctx: SetupContext): SetupBranch {
  const { blog } = ctx
  return {
    goal: ["получить версии постов на других языках с hreflang, картой сайта и llms.txt", "get versions of my posts in other languages with hreflang, a sitemap and llms.txt"],
    talk: [
      [
        "Спроси, на каком языке пишется канал и на каких языках читают мои клиенты; посоветуй начать с 1-2 языков. Спроси, что не переводить: название канала, бренды, продукты, имена. Значения проверь через draft_extension_settings.",
        "Ask which language the channel is written in and which languages my customers read; suggest starting with 1-2 languages. Ask what must stay untranslated: the channel name, brands, products, names. Check the values with draft_extension_settings.",
      ],
      [
        withBlog(`Проведи по сервису из открытого репозитория extensions/translate: npm run enable, npm run cli -- set languages ..., set glossary ..., npm run estimate -- --blog <канал>.seomeow.com (сколько знаков, модель не вызывается), npm run translate -- --blog <канал>.seomeow.com --limit 3, npm run serve. Команды и устройство: ${SITE_DOC("extension-translate")}.`, blog),
        withBlog(`Walk me through the service from the open repository extensions/translate: npm run enable, npm run cli -- set languages ..., set glossary ..., npm run estimate -- --blog <channel>.seomeow.com (characters, no model call), npm run translate -- --blog <channel>.seomeow.com --limit 3, npm run serve. Commands and design: ${SITE_DOC("extension-translate")}.`, blog),
      ],
      [
        "Скажи прямо: это бета. Без ключа модели перевод демонстрационный (помечен, у страниц noindex); настоящий - с OPENAI_API_KEY, совместимым адресом в OPENAI_BASE_URL или ANTHROPIC_API_KEY, и тексты постов уходят этому провайдеру. Архив - только после подтверждения (sync --confirm). В самом блоге SeoMeow адресов /en/ и hreflang пока нет: страницы можно выложить на своём сайте.",
        "Say plainly: it is beta. Without a model key the translation is a demo (marked, pages carry noindex); a real one needs OPENAI_API_KEY, a compatible address in OPENAI_BASE_URL or ANTHROPIC_API_KEY, and the posts' text goes to that provider. The archive only after a confirmation (sync --confirm). The SeoMeow blog itself has no /en/ addresses or hreflang yet: the pages can go on my own site.",
      ],
    ],
    mcp: ["С MCP посчитай архив сам: list_posts для канала, поле totalPosts.", "With MCP, count the archive yourself: list_posts for the channel, the totalPosts field."],
    honesty: [
      "Ты ничего не меняешь на канале сам, не запускаешь перевод архива без моего «да» и никому не пишешь.",
      "You change nothing on the channel yourself, do not translate the archive without my yes and message no one.",
    ],
    finale: [
      "В конце скажи мне одним сообщением: какие языки и что не переводить, сколько знаков покажет estimate и что делать с ключом модели.",
      "At the end, tell me in one message: which languages and what stays untranslated, how many characters estimate shows and what to do about the model key.",
    ],
  }
}

/** book (beta): which posts and what for, the open service builds the EPUB and PDFs (no model without a key), the dashboard after the team. */
function bookSetupPrompt(ctx: SetupContext): SetupBranch {
  const { blog } = ctx
  return {
    goal: ["собрать книгу из постов канала: EPUB для читалок и PDF для чтения или печати", "build a book from my channel's posts: an EPUB for e-readers and PDFs for reading or print"],
    talk: [
      [
        "Спроси, для чего книга (подарок читателям, лид-магнит или тираж) и из каких постов: период, теги или все; предложи период или 1-2 тега для первой книги. Значения проверь через draft_extension_settings.",
        "Ask what the book is for (a gift for readers, a lead magnet or a print run) and which posts go in: a period, tags or all; suggest a period or 1-2 tags for the first book. Check the values with draft_extension_settings.",
      ],
      [
        withBlog(`Проведи по сервису extensions/book из открытого репозитория github.com/seo-meow/seomeow-open (пока в ветке feat/phase-0, PR #1: git clone, git checkout feat/phase-0, npm install): npm run enable, npm run cli -- set scope.from ... (или set scope.tags ...), npm run estimate -- --blog <канал>.seomeow.com (посты, знаки, страницы; модель не вызывается), npm run build -- --blog <канал>.seomeow.com. Команды и устройство: ${SITE_DOC("extension-book")}.`, blog),
        withBlog(`Walk me through the extensions/book service from the open repository github.com/seo-meow/seomeow-open (for now on the feat/phase-0 branch, PR #1: git clone, git checkout feat/phase-0, npm install): npm run enable, npm run cli -- set scope.from ... (or set scope.tags ...), npm run estimate -- --blog <channel>.seomeow.com (posts, characters, pages; no model call), npm run build -- --blog <channel>.seomeow.com. Commands and design: ${SITE_DOC("extension-book")}.`, blog),
      ],
      [
        "Скажи прямо: это бета. Рекламные посты в книгу не попадут, а пересланные сервис пока не отличает (у поста нет признака пересылки) - их надо проверить самому. Без ключа модели редактуры нет (только лишние пробелы); с OPENAI_API_KEY, совместимым адресом в OPENAI_BASE_URL или ANTHROPIC_API_KEY она запускается только с --confirm, и тексты постов уходят этому провайдеру; модель старается сохранить голос, но правки надо перечитать. В книге не больше 400 самых ранних постов: если estimate пишет «the first N of M», в книге первые N из M - предложи сузить период или теги. В кабинете SeoMeow кнопки сборки пока нет: файлы остаются у меня.",
        "Say plainly: it is beta. Ad posts never go into the book, but the service cannot tell forwarded posts yet (a post has no forward mark) - I have to check those myself. Without a model key there is no editing (only extra spaces); with OPENAI_API_KEY, a compatible address in OPENAI_BASE_URL or ANTHROPIC_API_KEY it runs only with --confirm, and the posts' text goes to that provider; the model tries to keep the voice, but the edits need rereading. A book holds at most the 400 earliest posts: if estimate says \"the first N of M\", suggest narrowing the period or tags. The SeoMeow dashboard has no build button yet: the files stay with me.",
      ],
    ],
    mcp: [
      "С MCP посчитай сам: list_posts и list_tags для канала (totalPosts и теги), число постов по 2-3 тегам через list_posts с tag.",
      "With MCP, count it yourself: list_posts and list_tags for the channel (totalPosts and tags), the post count for 2-3 tags through list_posts with tag.",
    ],
    honesty: [
      "Ты ничего не меняешь на канале сам, не запускаешь редактуру моделью без моего «да» и никому не пишешь.",
      "You change nothing on the channel yourself, do not start AI editing without my yes and message no one.",
    ],
    finale: [
      "В конце скажи мне одним сообщением: какие посты в книге, сколько постов и страниц покажет estimate и где лежат готовые файлы.",
      "At the end, tell me in one message: which posts go in, how many posts and pages estimate shows and where the finished files are.",
    ],
  }
}

/** avatar (beta): the open service answers from the channel's posts and analyses it locally; MCP tools let the chat's own model write. */
function avatarSetupPrompt(ctx: SetupContext): SetupBranch {
  const { blog } = ctx
  return {
    goal: ["задавать вопросы своим постам и получать ответы со ссылками на посты, плюс разбор канала: темы, тон, что заходит, идеи постов", "ask my posts questions and get answers linking the posts, plus a channel analysis: themes, tone, what resonates, post ideas"],
    talk: [
      [
        "Спроси, какие вопросы я задал бы своим постам и что хочу от разбора; предложи «Как отвечать»: от лица автора или как ассистент. Значения проверь через draft_extension_settings; «Кто видит» - только «Только владелец канала», режим для читателей не собран.",
        "Ask which questions I would put to my posts and what I want from the analysis; suggest «Как отвечать» (how it answers): as the author or as an assistant. Check the values with draft_extension_settings; «Кто видит» (who sees it) is «Только владелец канала» (channel owner only) only, the reader mode is not built.",
      ],
      [
        withBlog(`Проведи по сервису extensions/avatar из открытого репозитория github.com/seo-meow/seomeow-open (пока в ветке feat/phase-0, PR #1: git clone, git checkout feat/phase-0, npm install): npm run enable, npm run index -- --blog <канал>.seomeow.com, npm run ask -- "вопрос", npm run report -- --views telegram (report.html), npm run serve - приватная страница чата на http://127.0.0.1:8790. Команды и устройство: ${SITE_DOC("extension-avatar")}.`, blog),
        withBlog(`Walk me through the extensions/avatar service from the open repository github.com/seo-meow/seomeow-open (for now on the feat/phase-0 branch, PR #1: git clone, git checkout feat/phase-0, npm install): npm run enable, npm run index -- --blog <channel>.seomeow.com, npm run ask -- "question", npm run report -- --views telegram (report.html), npm run serve - a private chat page at http://127.0.0.1:8790. Commands and design: ${SITE_DOC("extension-avatar")}.`, blog),
      ],
      [
        "Скажи прямо: это бета. Без ключа модели ответ - список самых подходящих постов со ссылками; с OPENAI_API_KEY, совместимым адресом в OPENAI_BASE_URL (в том числе локальная модель) или ANTHROPIC_API_KEY модель отвечает только по найденным постам, и их тексты уходят этому провайдеру. Ответ с выдуманным источником, неточной цитатой или ссылкой не показывается. Поиск по словам, не по смыслу: другие слова и синонимы он не находит. Кнопки в кабинете SeoMeow пока нет.",
        "Say plainly: it is beta. Without a model key the answer is a list of the most relevant posts with links; with OPENAI_API_KEY, a compatible address in OPENAI_BASE_URL (a local model too) or ANTHROPIC_API_KEY the model answers only from the posts found, and their text goes to that provider. An answer with an invented source, an inexact quote or a link is not shown. The search is by words, not meaning: it misses other words and synonyms. The SeoMeow dashboard has no button yet.",
      ],
    ],
    mcp: [
      "Если MCP запущен с SEOMEOW_MCP_AVATAR=1, отвечай на мои вопросы о канале через avatar_find_posts (только по выданным постам, со ссылками) и сделай разбор через avatar_channel_report; без флага - list_posts и get_post 10-15 последних постов без рекламы (isAdvertising), поиск - search_posts.",
      "If the MCP runs with SEOMEOW_MCP_AVATAR=1, answer my questions about the channel with avatar_find_posts (only from the posts it returns, with links) and make the analysis with avatar_channel_report; without the flag, use list_posts and get_post for 10-15 of the latest non-ad posts (isAdvertising), search with search_posts.",
    ],
    honesty: [
      "Ты ничего не меняешь на канале сам, не задаёшь ключ модели без моего «да» и никому не пишешь.",
      "You change nothing on the channel yourself, set no model key without my yes and message no one.",
    ],
    finale: [
      "В конце скажи мне одним сообщением: какие команды запустить, где лежит report.html и как открыть страницу чата.",
      "At the end, tell me in one message: which commands to run, where report.html is and how to open the chat page.",
    ],
  }
}

/** audio2text (beta): the open service finds and transcribes the channel's recordings with an engine of choice (local, no key, or by key); the blog block after the team. */
function audio2textSetupPrompt(ctx: SetupContext): SetupBranch {
  const { blog } = ctx
  return {
    goal: ["расшифровать голосовые, кружки и видео моего канала в текст под постом", "transcribe my channel's voice messages, round videos and videos into text under the post"],
    talk: [
      [
        "Спроси, сколько голосовых, кружков и видео я публикую и какой они длины; объясни, что пост с голосовым и короткой подписью блог сегодня закрывает от поисковиков (noindex: меньше 150 букв и цифр). Значения настроек проверь через draft_extension_settings.",
        "Ask how many voice messages, round videos and videos I post and how long they are; explain that today the blog hides a post with a voice message and a short caption from search engines (noindex: under 150 letters and digits). Check the setting values with draft_extension_settings.",
      ],
      [
        withBlog(`Проведи по сервису из открытого репозитория extensions/audio2text: npm run demo (без ключа и сети), затем npm run enable -- --blog <канал> (блог запоминается), npm run scan (ничего не скачивается), npm run cli -- set transcribe_archive true и npm run transcribe. Команды и устройство: ${SITE_DOC("extension-audio2text")}.`, blog),
        withBlog(`Walk me through the service from the open repository extensions/audio2text: npm run demo (no key, no network), then npm run enable -- --blog <channel> (the blog is saved), npm run scan (nothing is downloaded), npm run cli -- set transcribe_archive true and npm run transcribe. Commands and design: ${SITE_DOC("extension-audio2text")}.`, blog),
      ],
      [
        "Помоги выбрать движок: локальный whisper.cpp (brew install whisper-cpp ffmpeg, модель ggml-large-v3-turbo.bin в SEOMEOW_AUDIO2TEXT_WHISPER_MODEL) - без ключа, запись не уходит с компьютера; свой сервер на 127.0.0.1 (OPENAI_BASE_URL) - тоже без ключа; или платный внешний API только явно (SEOMEOW_AUDIO2TEXT_PROVIDER=openai и OPENAI_API_KEY) - запись уходит этому провайдеру, новые сразу, архив только с --confirm. Без движка - демо с пометкой. Скажи прямо: это бета, в самом блоге блока под постом пока нет, результат - файлы в out/ у меня.",
        "Help me choose an engine: local whisper.cpp (brew install whisper-cpp ffmpeg, the ggml-large-v3-turbo.bin model in SEOMEOW_AUDIO2TEXT_WHISPER_MODEL) - no key, the recording never leaves the computer; your own server on 127.0.0.1 (OPENAI_BASE_URL) - no key either; or a paid remote API, only explicitly (SEOMEOW_AUDIO2TEXT_PROVIDER=openai and OPENAI_API_KEY) - the recording goes to that provider, new ones right away, the archive only with --confirm. No engine means a marked demo. Say plainly: it is beta, the blog itself shows no block under the post yet, the result is files in out/ on my side.",
      ],
    ],
    mcp: [
      withBlog("С MCP найди короткие посты через list_posts (size 30) - среди них обычно голосовые.", blog),
      withBlog("With MCP, find the short posts with list_posts (size 30) - voice messages are usually among them.", blog),
    ],
    honesty: [
      "Ты ничего не меняешь на канале сам, не отправляешь записи внешнему провайдеру без моего «да» и никому не пишешь.",
      "You change nothing on the channel yourself, send no recordings to a remote provider without my yes and message no one.",
    ],
    finale: [
      "В конце скажи мне одним сообщением: сколько записей нашёл scan, какой движок выбран и где лежит out/<блог>/index.html.",
      "At the end, tell me in one message: how many recordings scan found, which engine is chosen and where out/<blog>/index.html is.",
    ],
  }
}

/** custom-domain (beta): pick a subdomain, the open service checks DNS and makes the edge config; SeoMeow's edge serves it once the team turns it on. */
function customDomainSetupPrompt(ctx: SetupContext): SetupBranch {
  const { blog } = ctx
  return {
    goal: ["открыть блог на своём домене вместо поддомена seomeow.com", "open the blog on my own domain instead of a seomeow.com subdomain"],
    talk: [
      [
        `Назови текущий адрес блога (${blog}). Спроси, какой домен я хочу и есть ли у меня доступ к его DNS; посоветуй поддомен своего сайта (blog.example.com): на него ставится CNAME-запись на <канал>.seomeow.com (в Cloudflare - «DNS only»).`,
        `Name the blog's current address (${blog}). Ask which domain I want and whether I can edit its DNS; suggest a subdomain of my site (blog.example.com): it takes a CNAME record to <channel>.seomeow.com (in Cloudflare - “DNS only”).`,
      ],
      [
        `Проведи по сервису из открытого репозитория extensions/custom-domain (ключ не нужен): npm run enable, npm run cli -- set domain <домен> (покажет запись), затем npm run check. Команды и устройство: ${SITE_DOC("extension-custom-domain")}.`,
        `Walk me through the service from the open repository extensions/custom-domain (no key needed): npm run enable, npm run cli -- set domain <domain> (shows the record), then npm run check. Commands and design: ${SITE_DOC("extension-custom-domain")}.`,
      ],
      [
        "Скажи прямо: это бета. Край сети SeoMeow пока не обслуживает свои домены (npm run check покажет edge_default_cert), поэтому блог откроется на домене только за моим сервером с конфигурацией из npm run edge -- caddy, traefik или nginx; без сервера запись в DNS лучше добавить после включения командой. Canonical пока остаётся на поддомене.",
        "Say plainly: it is beta. SeoMeow's edge does not serve custom domains yet (npm run check shows edge_default_cert), so the blog opens on the domain only behind my own server with the config from npm run edge -- caddy, traefik or nginx; without a server, the DNS record is better added once the team turns it on. Canonical stays on the subdomain for now.",
      ],
    ],
    mcp: ["С MCP вызови get_channel и сверь адрес блога: на него должна указывать CNAME-запись.", "With MCP, call get_channel and check the blog's address: the CNAME record must point to it."],
    honesty: [
      "Ты ничего не меняешь на канале сам, не правишь DNS и сервер и никому не пишешь: запись добавляю и сервис запускаю я.",
      "You change nothing on the channel yourself, edit no DNS or server and message no one: I add the record and run the service.",
    ],
    finale: [
      "В конце скажи мне одним сообщением: какой домен выбрать, какую запись добавить в DNS и что показал npm run check.",
      "At the end, tell me in one message: which domain to pick, which DNS record to add and what npm run check showed.",
    ],
  }
}

/** comments (beta): the discussion group, the widget code for one's own site today, the blog after the team turns it on. */
function commentsSetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["показать обсуждение поста из Telegram под этим постом на сайте", "show a post's Telegram discussion under that post on the site"],
    talk: [
      [
        "Спроси, привязана ли к каналу группа обсуждений, и если нет, объясни, как привязать: Telegram, настройки канала, «Обсуждение». Без неё комментариев не будет, останется кнопка «Обсудить в Telegram».",
        "Ask whether a discussion group is linked to the channel, and if not, explain how: Telegram, channel settings, “Discussion”. Without it there are no comments, only the “Обсудить в Telegram” button stays.",
      ],
      [
        `Скажи прямо: это бета. В блоге ${ctx.blog} виджет под постами появится, когда команда SeoMeow включит расширение на своей стороне; до этого в кабинете (${ctx.dashboard}) у карточки нет переключателя.`,
        `Say plainly: it is beta. On the blog ${ctx.blog} the widget under posts appears once the SeoMeow team turns the extension on on its side; until then the card in the dashboard (${ctx.dashboard}) has no switch.`,
      ],
      [
        "Если у меня есть свой сайт, дай готовый код официального виджета Telegram для одного поста (номер поста - первое число в адресе поста блога) и скажи, куда его вставить.",
        "If I have my own site, give me the ready code of the official Telegram widget for one post (the post number is the first number in the blog post address) and tell me where to put it.",
      ],
      [
        "Объясни разницу: виджет рисует Telegram (имена и аватары как в Telegram), а «Список» кладёт комментарии в HTML страницы с разметкой для поисковиков и только отображаемыми именами - для него разработчик запускает сервис comments из открытого репозитория.",
        "Explain the difference: Telegram draws the widget (names and avatars as in Telegram), while “List” puts the comments into the page HTML with markup for search engines and display names only - for that a developer runs the comments service from the open repository.",
      ],
    ],
    honesty: [
      "Ты ничего не меняешь на канале сам, не правишь сайт и никому не пишешь: код вставляю и расширение включаю я.",
      "You change nothing on the channel yourself, edit no site and message no one: I paste the code and turn the extension on.",
    ],
  }
}

/** is-ai-ready: the card and its button (beta: the audit by its own link), the report in plain words, no ranking promise. */
function isAiReadySetupPrompt(ctx: SetupContext): SetupBranch {
  return {
    goal: ["проверить, готов ли мой блог к ИИ-поиску", "check whether my blog is ready for AI search"],
    talk: [
      [
        `Скажи, где в кабинете (${ctx.dashboard}) карточка «${ctx.name}»: включить расширение и нажать «Проверить блог». Предупреди: это бета, пока кнопки нет - открой ${IS_AI_READY_URL} и введи адрес ${ctx.blog}.`,
        `Tell me where in the dashboard (${ctx.dashboard}) the "${ctx.name}" card is: turn the extension on and press "Проверить блог" (check the blog). Warn me: it is beta, until the button is there open ${IS_AI_READY_URL} and enter ${ctx.blog}.`,
      ],
      [
        "Когда я пришлю отчёт или его пункты, объясни простыми словами, что поправить в постах и описании канала, а что SeoMeow уже делает сам (robots.txt, sitemap, llms.txt).",
        "When I send the report or its items, explain in plain words what to fix in the posts and the channel description, and what SeoMeow already does on its own (robots.txt, sitemap, llms.txt).",
      ],
      [
        "Не обещай место в поиске или в ответах ИИ: оценка - это проверка признаков страницы. Фразы про выдачу на странице проверки - реклама GolOps, а не результат проверки.",
        "Promise no position in search or in AI answers: the score checks signals on the page. Lines about search results on the audit page are GolOps marketing, not the audit's result.",
      ],
      [
        "Объясни, что выключение убирает только кнопку из кабинета, на блоге ничего не меняется.",
        "Explain that turning it off only removes the button from the dashboard, nothing changes on the blog.",
      ],
    ],
    honesty: [
      "Ты ничего не меняешь на канале сам и не запускаешь проверку за меня: включаю и проверяю я.",
      "You change nothing on the channel yourself and do not run the audit for me: I turn it on and run it.",
    ],
  }
}

// ---------- prefilled chat links ----------

/** A chat link longer than this may be cut by the chat or the browser: then the link only opens the chat. */
export const PREFILL_URL_MAX = 6000

export const CHAT_LINKS = {
  chatgpt: { name: "ChatGPT", icon: "openai.svg", base: "https://chatgpt.com/", prefill: (q: string) => `https://chatgpt.com/?q=${encodeURIComponent(q)}` },
  claude: { name: "Claude", icon: "claude.svg", base: "https://claude.ai/new", prefill: (q: string) => `https://claude.ai/new?q=${encodeURIComponent(q)}` },
} as const

export type ChatKey = keyof typeof CHAT_LINKS

/** The chat with the prompt already typed, or just the chat when the link would be too long. */
export function chatLink(chat: ChatKey, prompt: string): { href: string; prefilled: boolean } {
  const url = CHAT_LINKS[chat].prefill(prompt)
  return url.length <= PREFILL_URL_MAX ? { href: url, prefilled: true } : { href: CHAT_LINKS[chat].base, prefilled: false }
}
