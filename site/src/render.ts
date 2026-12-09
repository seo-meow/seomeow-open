import type { ChangelogEntry, ExtensionManifest } from "@seomeow/sdk"
import { channelBaseUrl } from "@seomeow/sdk"
import { assetUrl, developerPill, esc, extHref, iconTile, verifiedBadge, previewHtml, priceLabel, type RegistryIndex, renderCard, sortExtensions, TOPICS, UI_ICONS } from "./catalog.js"
import { embedSnippet } from "../../packages/mcp/src/snippet.js"
import { COMMUNITY_URL, DASHBOARD_EXTENSIONS_PATH, FEEDBACK_API_BASE, githubBlobUrl, LOGIN_URL, SHOW_GITHUB_LINKS } from "./config.js"
import {
  AGENT_TOOLS,
  type AgentTool,
  CHAT_LINKS,
  type ChatKey,
  chatLink,
  CREATE_COMMAND,
  customizeId,
  devPrompt,
  FORK_COMMAND,
  ID_PATTERN,
  MCP_COMMANDS,
  type PromptMode,
  setupPrompt,
  TOOL_NAMES,
} from "./devprompt.js"
import { distHref, docHref, extensionDocHref } from "./docs.js"
import { renderQuickstart } from "./quickstart.js"
import { developerRunCommand, displayName, type Guide, guideFor, isCoreExtension } from "./guides.js"
import {
  CATEGORY_NAMES,
  type Lang,
  SCOPE_NAMES,
  STATUS_NAMES,
  STRINGS,
} from "./i18n.js"

/**
 * Pure HTML-string renderers. No DOM access here, so every page renders in tests
 * (and could be pre-rendered) from registry data alone. Every value from a manifest is escaped.
 */

export {
  EMPTY_FILTERS,
  esc,
  extHref,
  type Filters,
  filterExtensions,
  type RegistryIndex,
  renderCard,
  renderHome,
  renderResults,
  type SiteMeta,
  sortExtensions,
} from "./catalog.js"

/** A real blog for live demos (the embed preview, sample links): they need a channel that exists. */
export const DEFAULT_CHANNEL = "Alexandr_Palchikov"
/** What channel fields show as a placeholder: a neutral name, not a real channel. */
export const PLACEHOLDER_CHANNEL = "mychannel"

function safeHref(url: string | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null
}

/** An example's address: https as is, a marketplace demo path (demo/...) next to the built site. */
export function exampleHref(url: string): string | null {
  if (/^https:\/\//i.test(url)) return url
  return /^demo\/[A-Za-z0-9._\-/?=&]+$/.test(url) && !url.includes("..") ? distHref(url) : null
}

/**
 * "See an example" next to the main button: one example is a link, several are a menu of cases.
 * Both open in a new tab. No examples, no button.
 */
export function examplesButton(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const items = (ext.examples ?? []).flatMap((e) => {
    const href = exampleHref(e.url)
    return href ? [{ href, title: e.title[lang], note: e.note?.[lang] }] : []
  })
  if (!items.length) return ""
  if (items.length === 1) {
    const [one] = items
    return `<a class="btn btn-lg btn-example" href="${esc(one!.href)}" target="_blank" rel="noopener" title="${esc(one!.title)}" data-example data-track="detail-example" data-track-ext="${esc(ext.id)}">${esc(t.exampleCta)}${UI_ICONS.external}</a>`
  }
  const links = items
    .map((i) => `<a class="examples-item" href="${esc(i.href)}" target="_blank" rel="noopener" data-track="example-item" data-track-ext="${esc(ext.id)}"><span class="examples-title">${esc(i.title)}${UI_ICONS.external}</span>${i.note ? `<span class="examples-note">${esc(i.note)}</span>` : ""}</a>`)
    .join("")
  return `<details class="examples" data-examples><summary class="btn btn-lg btn-example" data-track="detail-example" data-track-ext="${esc(ext.id)}">${esc(t.exampleCta)}${UI_ICONS.chevron}</summary><div class="examples-menu" role="group" aria-label="${esc(t.examplesMenu)}">${links}</div></details>`
}

/** The manifest file as served by the site (dist/manifests/<id>.yaml); GitHub only when GitHub links are on. */
export function manifestUrl(id: string): string {
  const path = `registry/extensions/${encodeURIComponent(id)}/extension.yaml`
  return SHOW_GITHUB_LINKS ? githubBlobUrl(path) : distHref(`manifests/${encodeURIComponent(id)}.yaml`)
}

function badges(ext: ExtensionManifest, lang: Lang, registry?: RegistryIndex): string {
  const t = STRINGS[lang]
  const parts = [`<span class="pill status-${esc(ext.status)}">${esc(STATUS_NAMES[lang][ext.status])}</span>`]
  parts.push(developerPill(ext, lang))
  if (isCoreExtension(ext.id)) parts.push(`<span class="pill pill-core">${esc(t.coreLabel)}</span>`)
  const price = priceLabel(ext, lang)
  if (price) parts.push(`<span class="pill pill-paid">${esc(price)}</span>`)
  // The version scrolls to the update history further down (a link to this page; the app scrolls, the hash route stays).
  if (ext.version && ext.changelog?.length) parts.push(`<a class="pill pill-version" href="${extHref(ext.id)}" data-changelog-jump title="${esc(t.changelogTitle)}">v${esc(ext.version)}</a>`)
  parts.push(`<span class="by">${ext.kind === "builtin" ? `SeoMeow · ${esc(t.builtinLabel)}` : esc(ext.author.name)}</span>`)
  if (ext.forked_from) {
    const origin = registry?.extensions.find((e) => e.id === ext.forked_from)
    const label = origin ? displayName(origin, lang) : ext.forked_from
    parts.push(`<span class="fork-of">${esc(t.forkOf)} <a href="${extHref(ext.forked_from)}">${esc(label)}</a></span>`)
  }
  return `<div class="badges">${parts.join("")}</div>`
}

function copyBlock(code: string, lang: Lang, id?: string): string {
  const t = STRINGS[lang]
  return `<div class="code"><pre tabindex="0" aria-label="${esc(t.codeLabel)}"><code${id ? ` id="${esc(id)}"` : ""}>${esc(code)}</code></pre><button type="button" class="btn btn-sm copy" data-copy>${esc(t.copy)}</button></div>`
}

// ---------- detail page ----------

function modeLabel(guide: Guide, lang: Lang): string {
  if (guide.modeLabel) return guide.modeLabel[lang]
  const t = STRINGS[lang]
  if (guide.mode === "auto") return t.stepsAuto
  if (guide.mode === "dashboard") return t.stepsDashboard
  if (guide.mode === "soon") return t.stepsSoon
  return t.howToConnect
}

function channelLinksBlock(guide: Guide, lang: Lang): string {
  if (!guide.channelLinks?.length) return ""
  const t = STRINGS[lang]
  const paths = guide.channelLinks.map((l) => l.path).join(" ")
  const labels = guide.channelLinks.map((l) => l.label[lang]).join("|")
  return `<form class="channel-form" data-channel-links data-paths="${esc(paths)}" data-labels="${esc(labels)}" novalidate>
  <h3>${esc(t.tryOnChannel)}</h3>
  <div class="row">
    <label class="field"><span>${esc(t.channelLabel)}</span><input name="channel" value="${esc(DEFAULT_CHANNEL)}" autocomplete="off" spellcheck="false" aria-describedby="channel-hint"></label>
    <button type="submit" class="btn">${esc(t.show)}</button>
  </div>
  <p class="hint" id="channel-hint">${esc(t.channelHint)}</p>
  <ul class="channel-links" aria-live="polite">${renderChannelLinks(DEFAULT_CHANNEL, guide.channelLinks.map((l) => l.path), guide.channelLinks.map((l) => l.label[lang]))}</ul>
</form>`
}

export function renderChannelLinks(channel: string, paths: string[], labels: string[]): string {
  const base = channelBase(channel)
  if (!base) return ""
  return paths
    .map((path, i) => {
      const url = `${base}${path}`
      return `<li><span>${esc(labels[i] ?? path)}:</span> <a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></li>`
    })
    .join("")
}

/** `https://<sub>.seomeow.com` for a channel name, or null when the name is invalid. */
export function channelBase(channel: string): string | null {
  try {
    return channelBaseUrl(channel)
  } catch {
    return null
  }
}

export function renderSnippet(channel: string, limit: number, theme: "auto" | "light" | "dark", lang: Lang): string | null {
  try {
    return embedSnippet({ channel, variant: "script", limit, theme, lang })
  } catch {
    return null
  }
}

function embedBlock(lang: Lang): string {
  const t = STRINGS[lang]
  const snippet = renderSnippet(DEFAULT_CHANNEL, 3, "auto", lang) ?? ""
  const themes = (["auto", "light", "dark"] as const)
    .map((v) => `<option value="${v}">${esc(t.themeNames[v])}</option>`)
    .join("")
  const limits = [1, 3, 5, 10].map((n) => `<option${n === 3 ? " selected" : ""}>${n}</option>`).join("")
  return `<section class="panel embed-panel" aria-labelledby="preview-title">
  <form class="channel-form" data-embed-form novalidate>
    <div class="row">
      <label class="field grow"><span>${esc(t.channelLabel)}</span><input name="channel" value="${esc(DEFAULT_CHANNEL)}" autocomplete="off" spellcheck="false" aria-describedby="embed-hint"></label>
      <label class="field"><span>${esc(t.limitLabel)}</span><select name="limit">${limits}</select></label>
      <label class="field"><span>${esc(t.themeLabel)}</span><select name="theme">${themes}</select></label>
      <button type="submit" class="btn btn-primary">${esc(t.show)}</button>
    </div>
    <p class="hint" id="embed-hint" data-embed-hint>${esc(t.channelHint)}</p>
  </form>
  <div class="embed-grid">
    <div>
      <h3 id="preview-title">${esc(t.previewTitle)}</h3>
      <div class="embed-preview" data-embed-preview><seomeow-feed channel="${esc(DEFAULT_CHANNEL)}" limit="3" theme="auto" lang="${lang}"></seomeow-feed></div>
    </div>
    <div>
      <h3>${esc(t.snippetTitle)}</h3>
      ${copyBlock(snippet, lang, "embed-snippet")}
      <p class="hint">${esc(t.snippetHelp)}</p>
      <p class="hint muted">${esc(t.snippetCdnNote)}</p>
    </div>
  </div>
</section>`
}

type JsonObject = Record<string, unknown>

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {}
}

/** `title` / `description` of a settings schema node, with the `x-en` translation for English. */
function localized(node: JsonObject, key: "title" | "description", lang: Lang): string {
  const en = asObject(node["x-en"])
  const value = lang === "en" && typeof en[key] === "string" ? en[key] : node[key]
  return typeof value === "string" ? value : ""
}

export function languageName(code: string, lang: Lang): string {
  try {
    const name = new Intl.DisplayNames([lang], { type: "language" }).of(code)
    if (name && name !== code) return name.charAt(0).toUpperCase() + name.slice(1)
  } catch {
    // Intl.DisplayNames missing: fall back to the code.
  }
  return code.toUpperCase()
}

/** One read-only form control generated from a JSON Schema node. */
function settingField(key: string, node: JsonObject, lang: Lang): string {
  const label = esc(localized(node, "title", lang) || key)
  const help = localized(node, "description", lang)
  const helpHtml = help ? `<p class="hint">${esc(help)}</p>` : ""
  const items = asObject(node.items)
  const block = (inner: string) => `<div class="setting"><div class="setting-label">${label}</div>${helpHtml}${inner}</div>`
  if (node.type === "array" && (Array.isArray(items.enum) || Array.isArray(items.oneOf))) {
    const options = Array.isArray(items.oneOf)
      ? items.oneOf.map((o) => asObject(o))
      : (items.enum as unknown[]).map((v) => ({ const: v }) as JsonObject)
    const chips = options
      .map((o) => {
        const value = String(o.const ?? "")
        const display = localized(o, "title", lang) || (key === "languages" ? languageName(value, lang) : value)
        const code = display === value ? "" : ` <span class="chip-count">${esc(value)}</span>`
        return `<span class="chip chip-static" title="${esc(value)}">${esc(display)}${code}</span>`
      })
      .join("")
    return block(`<div class="chips">${chips}</div>`)
  }
  if (Array.isArray(node.oneOf) || Array.isArray(node.enum)) {
    const options = Array.isArray(node.oneOf)
      ? node.oneOf.map((o) => asObject(o))
      : (node.enum as unknown[]).map((v) => ({ const: v }) as JsonObject)
    const radios = options
      .map((o) => {
        const value = String(o.const ?? "")
        const optTitle = localized(o, "title", lang) || value
        const optHelp = localized(o, "description", lang)
        const checked = node.default === o.const ? " checked" : ""
        return `<label class="radio"><input type="radio" name="setting-${esc(key)}" disabled${checked}><span><strong>${esc(optTitle)}</strong>${optHelp ? `<span class="radio-help">${esc(optHelp)}</span>` : ""}</span></label>`
      })
      .join("")
    return `<fieldset class="setting" disabled><legend class="setting-label">${label}</legend>${helpHtml}${radios}</fieldset>`
  }
  if (node.type === "object") {
    const inner = Object.entries(asObject(node.properties))
      .map(([k, v]) => settingField(k, asObject(v), lang))
      .join("")
    return block(`<div class="settings-nested">${inner}</div>`)
  }
  if (node.type === "array") {
    const example = key === "glossary" ? ["SeoMeow", "Telegram"] : []
    const tags = example.map((w) => `<span class="tag">${esc(w)}</span>`).join("")
    const placeholder = lang === "en" ? "Add…" : "Добавить…"
    return block(`<div class="tag-input" aria-disabled="true">${tags}<span class="muted">${esc(placeholder)}</span></div>`)
  }
  if (node.type === "integer" || node.type === "number") {
    const value = typeof node.default === "number" ? String(node.default) : ""
    return `<label class="setting"><span class="setting-label">${label}</span>${helpHtml}<input class="number" type="number" value="${esc(value)}" disabled></label>`
  }
  if (node.type === "boolean") {
    const checked = node.default === true ? " checked" : ""
    return `<label class="setting checkbox"><input type="checkbox" disabled${checked}><span>${label}</span></label>${helpHtml}`
  }
  const example = Array.isArray(node.examples) ? String(node.examples[0] ?? "") : ""
  const type = node.format === "date" ? "date" : "text"
  return `<label class="setting"><span class="setting-label">${label}</span>${helpHtml}<input class="text" type="${type}" placeholder="${esc(example)}" disabled></label>`
}

/** Read-only preview of the extension's settings form, generated from its JSON Schema. */
export function renderSettingsPreview(ext: ExtensionManifest, lang: Lang): string {
  const props = asObject(ext.settings?.properties)
  const entries = Object.entries(props)
  if (entries.length === 0) return ""
  const soon = ext.status === "planned"
  const title = lang === "en" ? "Settings" : "Настройки"
  const note =
    lang === "en"
      ? soon
        ? "This is how the settings will look. They become available when the extension goes live."
        : "Preview of the settings form. Change them after connecting the extension."
      : soon
        ? "Так будут выглядеть настройки. Они станут доступны, когда расширение заработает."
        : "Так выглядит форма настроек. Менять их можно после подключения."
  const fields = entries.map(([key, raw]) => settingField(key, asObject(raw), lang)).join("")
  const soonBadge = soon ? ` <span class="pill status-planned">${esc(STATUS_NAMES[lang].planned)}</span>` : ""
  return `<section class="panel settings-preview" aria-labelledby="settings-title">
  <h2 id="settings-title">${esc(title)}${soonBadge}</h2>
  <p class="hint">${esc(note)}</p>
  <form class="settings-form">${fields}</form>
</section>`
}

/** "Extension docs" row of the developer block, when docs/extensions/<id>.md is built. */
function extensionDocRow(id: string, label: string): [string, string][] {
  const href = extensionDocHref(id)
  return href ? [[label, `<a href="${esc(href)}">docs/extensions/${esc(id)}.md</a>`]] : []
}

/** Visible link to the extension's own doc next to "Customize for yourself", or "". */
function extensionDocLink(id: string, label: string): string {
  const href = extensionDocHref(id)
  return href ? `<a class="btn" href="${esc(href)}" data-ext-doc>${esc(label)}</a>` : ""
}

function devBlock(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const notes = guideFor(ext).devNotes ?? []
  const list = (values: string[] | undefined, map?: Record<string, string>) =>
    values && values.length
      ? values.map((v) => `<code>${esc(v)}</code>${map?.[v] ? ` <span class="muted">${esc(map[v])}</span>` : ""}`).join("<br>")
      : `<span class="muted">${esc(t.devNone)}</span>`
  const link = (url: string | undefined) => {
    const href = safeHref(url)
    return href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(href)}</a>` : `<span class="muted">${esc(t.devNone)}</span>`
  }
  const manifest = manifestUrl(ext.id)
  const manifestLink = /^https?:/.test(manifest)
    ? link(manifest)
    : `<a href="${esc(manifest)}" target="_blank" rel="noopener">registry/extensions/${esc(ext.id)}/extension.yaml</a>`
  const rows: [string, string][] = [
    ["id", `<code>${esc(ext.id)}</code>`],
    [t.devKind, `<code>${esc(ext.kind)}</code> <span class="muted">${esc(t.kindNames[ext.kind])}</span>`],
    [t.devScopes, list(ext.scopes, SCOPE_NAMES[lang])],
    [t.devEvents, list(ext.events)],
    [t.devSources, list(ext.sources)],
    [t.devLicense, ext.license ? `<code>${esc(ext.license)}</code>` : `<span class="muted">${esc(t.devNone)}</span>`],
    [t.devManifest, manifestLink],
    [t.devRepo, link(ext.repo)],
    ...extensionDocRow(ext.id, t.devDocs),
    [t.devHomepage, link(ext.homepage)],
    ...notes.map((n): [string, string] => [n.label[lang], esc(n.text[lang])]),
  ]
  const mcp = AGENT_TOOLS.map((tool) => `<div class="dev-mcp-item"><span class="dev-mcp-name">${esc(TOOL_NAMES[tool])}</span>${copyBlock(MCP_COMMANDS[tool], lang)}</div>`).join("")
  return `<details class="panel dev">
  <summary><span>${esc(t.forDevelopers)}</span> <span class="muted">${esc(t.devSummary)}</span></summary>
  <dl class="dev-table">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
  <section class="dev-mcp" aria-labelledby="dev-mcp-title">
    <h3 id="dev-mcp-title">${esc(t.devMcpTitle)}</h3>
    <p class="hint">${esc(t.devMcpText)}</p>
    ${mcp}
    <p class="dev-mcp-actions"><button type="button" class="btn" data-dev-open="customize" data-dev-ext="${esc(ext.id)}" data-track="dev-customize" data-track-ext="${esc(ext.id)}">${UI_ICONS.wrench}${esc(t.devCustomize)}</button></p>
  </section>
  ${copyBlock(JSON.stringify(ext, null, 2), lang)}
</details>`
}

export function renderDetail(registry: RegistryIndex, id: string, lang: Lang, channel = ""): string {
  const t = STRINGS[lang]
  const ext = registry.extensions.find((e) => e.id === id)
  if (!ext) {
    return `<a class="back" href="#/">${esc(t.back)}</a>
<section class="hero"><h1 tabindex="-1">${esc(t.notFoundTitle)}</h1><p class="lead">${esc(t.notFoundText)}</p></section>`
  }
  const guide = guideFor(ext)
  const name = displayName(ext, lang)
  const cats = TOPICS.filter((tp) => tp.match(ext))
    .map((tp) => `<a class="chip chip-link" href="#/?cat=${esc(tp.key)}">${tp.icon}${esc(tp.label[lang])}</a>`)
    .join("")
  const action = !guide.action
    ? ""
    : guide.action.href && safeHref(guide.action.href)
      ? `<p><a class="btn btn-primary" href="${esc(guide.action.href)}" target="_blank" rel="noopener" data-track="guide-action" data-track-ext="${esc(ext.id)}">${esc(guide.action.label[lang])}</a></p>`
      : `<p><button type="button" class="btn btn-primary" disabled data-action-soon>${esc(guide.action.label[lang])} <span class="btn-soon">${esc(t.actionSoon)}</span></button></p>`
  const steps = guide.steps.map((s) => `<li>${esc(s[lang])}</li>`).join("")
  const widget =
    guide.widget === "embed" ? embedBlock(lang) : guide.widget === "settings-preview" ? renderSettingsPreview(ext, lang) : ""

  return `<a class="back" href="#/">${esc(t.back)}</a>
<article class="detail" data-detail-id="${esc(ext.id)}">
  <header class="detail-head">
    ${iconTile(ext, "lg")}
    <div class="detail-titles">
      <h1 tabindex="-1">${esc(name)}${verifiedBadge(ext, lang)}</h1>
      ${badges(ext, lang, registry)}
    </div>
    <div class="detail-actions">
      ${examplesButton(ext, lang)}
      <button type="button" class="btn btn-go btn-lg" data-connect-jump aria-controls="connect" data-track="${guideFor(ext).developer && !isCoreExtension(ext.id) && ext.status !== "planned" ? "detail-run-local" : "detail-connect"}" data-track-ext="${esc(ext.id)}">${esc(connectCtaLabel(ext, lang))}${UI_ICONS.arrow}</button>
    </div>
  </header>
  <div class="detail-media">${previewHtml(ext, lang, true)}</div>
  ${renderConnect(ext, lang, channel)}
  <section class="panel">
    <h2>${esc(t.whatItGives)}</h2>
    <p class="big">${esc(ext.description[lang])}</p>
    <div class="chips">${cats}</div>
  </section>
  <section class="panel connect connect-${guide.mode}">
    <h2>${esc(t.connectDetails)}</h2>
    <p class="mode"><span class="mode-dot" aria-hidden="true"></span>${esc(modeLabel(guide, lang))}</p>
    <ol class="steps">${steps}</ol>
    ${guide.note ? `<p class="note">${esc(guide.note[lang])}</p>` : ""}
    ${action}
    ${channelLinksBlock(guide, lang)}
  </section>
  ${widget}
  ${changelogBlock(ext, lang)}
  ${authorsBlock(ext, lang)}
  ${forksBlock(registry, ext, lang)}
  ${renderFeedbackForm(ext, lang)}
  ${devBlock(ext, lang)}
</article>`
}

// ---------- connect in 3 steps ----------

/** The header button: what the connect block offers for this extension. */
export function connectCtaLabel(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  if (isCoreExtension(ext.id)) return t.connectCtaCore
  if (ext.status === "planned") return t.connectCtaPlanned
  return guideFor(ext).developer ? t.connectCtaDeveloper : t.connectCta
}

/** The blog's dashboard, extensions page; the SeoMeow login when the channel is not known. */
export function dashboardHref(channel: string): string {
  const base = channel.trim() ? channelBase(channel.trim()) : null
  return base ? `${base}${DASHBOARD_EXTENSIONS_PATH}` : LOGIN_URL
}

/** Everything in the connect block that follows the channel field: the app updates these in place. */
export interface ConnectData {
  prompt: string
  dashboard: string
  /** The channel was typed and is a valid name. */
  known: boolean
  /** Typed but not a channel name. */
  invalid: boolean
  chats: Record<ChatKey, { href: string; prefilled: boolean }>
}

export function connectData(ext: ExtensionManifest, lang: Lang, channel: string): ConnectData {
  const ch = channel.trim()
  const known = Boolean(ch && channelBase(ch))
  const prompt = setupPrompt(lang, "claude", ext, known ? ch : "")
  const chats = { chatgpt: chatLink("chatgpt", prompt), claude: chatLink("claude", prompt) }
  return { prompt, dashboard: dashboardHref(known ? ch : ""), known, invalid: Boolean(ch) && !known, chats }
}

/** A monochrome logo (site/assets/brands, Simple Icons, CC0) painted in the button's text colour. */
function brandIcon(file: string): string {
  return `<span class="brand-icon" aria-hidden="true" style="--icon:url('${esc(assetUrl(`site/assets/brands/${file}`) ?? "")}')"></span>`
}

/** Core extensions: one line instead of three steps, with a link to check it. */
function connectCore(ext: ExtensionManifest, lang: Lang, channel: string): string {
  const t = STRINGS[lang]
  const guide = guideFor(ext)
  const known = channel.trim() ? channelBase(channel.trim()) : null
  const base = known ?? channelBase(DEFAULT_CHANNEL) ?? ""
  const path = guide.channelLinks?.[0]?.path
  const href = path ? `${base}${path}` : `${base}/dashboard`
  const label = known ? (path ? t.connectCoreCheck : t.connectCoreCheckDashboard) : t.connectCoreExample
  return `<section class="panel connect-core" id="connect" tabindex="-1" aria-labelledby="connect-title">
  <span class="connect-core-icon" aria-hidden="true">${UI_ICONS.check}</span>
  <p><strong id="connect-title">${esc(t.connectCoreTitle)}</strong> <span class="muted">${esc(t.connectCoreText)}</span></p>
  <a class="btn" href="${esc(href)}" target="_blank" rel="noopener" data-connect-core>${esc(label)}</a>
</section>`
}

/** The number circle of a step: the number, or a check once the step is done. */
function flowMark(n: number): string {
  return `<span class="flow-n" aria-hidden="true"><span class="flow-num">${n}</span><span class="flow-done">${UI_ICONS.check}</span></span>`
}

/**
 * The connect block right under the preview: three steps, one action each. 1) copy the prompt (the
 * channel is optional and only makes the links exact), 2) paste it into a chat (ChatGPT or Claude
 * open in a new tab and get the prompt too; any other chat works), 3) the dashboard. The current step
 * is highlighted and the next one lights up after the action. The AI-chat modal stays for ?open=setup.
 */
export function renderConnect(ext: ExtensionManifest, lang: Lang, channel = ""): string {
  if (isCoreExtension(ext.id)) return connectCore(ext, lang, channel)
  const t = STRINGS[lang]
  const guide = guideFor(ext)
  const planned = ext.status === "planned"
  const data = connectData(ext, lang, channel)
  const chatButtons = (Object.keys(CHAT_LINKS) as ChatKey[])
    .map(
      (key) =>
        `<a class="btn btn-lg flow-chat" href="${esc(data.chats[key].href)}" target="_blank" rel="noopener" data-connect-open="${key}" data-prefilled="${data.chats[key].prefilled}" data-track="connect-chat" data-track-ext="${esc(ext.id)}">${brandIcon(CHAT_LINKS[key].icon)}<span>${esc(CHAT_LINKS[key].name)}</span></a>`,
    )
    .join("")
  const auto = guide.mode === "auto"
  const developer = !planned ? guide.developer : undefined
  const docHrefDev = developer ? extensionDocHref(ext.id) : null
  // Developer-only (works today only as a service in this repository): step 3 runs it, the dashboard has nothing yet.
  const step3 = planned
    ? `<h3>${esc(t.connectStep3Planned)}</h3><p class="flow-line">${esc(t.connectStep3PlannedText)}</p>`
    : developer
      ? `<h3>${esc(t.connectStep3Developer)}</h3>
        <p class="flow-line">${esc(t.connectStep3DeveloperText)}</p>
        ${copyBlock(developerRunCommand(ext.id, developer.demo), lang)}
        ${docHrefDev ? `<div class="flow-actions"><a class="btn btn-lg" href="${esc(docHrefDev)}" data-connect-doc data-track="connect-doc" data-track-ext="${esc(ext.id)}">${esc(t.connectStep3DeveloperDoc)}</a></div>` : ""}
        <p class="flow-line" data-connect-later>${esc(t.connectStep3DeveloperLater)}</p>`
      : `<h3>${esc(auto ? t.connectStep3Auto : t.connectStep3)}</h3>
        <p class="flow-line">${esc(auto ? (guide.step3Note?.[lang] ?? t.connectStep3AutoText) : t.connectStep3Text)}</p>
        <div class="flow-actions"><a class="btn btn-lg" href="${esc(data.dashboard)}" target="_blank" rel="noopener" data-connect-dashboard data-track="connect-dashboard" data-track-ext="${esc(ext.id)}"><img class="flow-logo" src="assets/seomeow-logo.png" alt="" width="20" height="20">${esc(t.connectOpenDashboard)}</a></div>`
  const title = planned ? t.connectTitlePlanned : developer ? t.connectTitleDeveloper : t.connectTitle
  return `<section class="panel connect-flow" id="connect" aria-labelledby="connect-title" data-connect data-ext="${esc(ext.id)}">
  <h2 id="connect-title">${esc(title)}</h2>
  <ol class="flow" role="list">
    <li class="flow-step" data-connect-step="1" data-state="active">
      ${flowMark(1)}
      <div class="flow-body">
        <h3>${esc(t.connectStep1)}</h3>
        <label class="flow-channel" for="connect-channel"><span>${esc(t.connectChannelLabel)} <span class="muted">${esc(t.connectOptional)}</span></span>
          <input id="connect-channel" class="flow-input" data-connect-channel value="${esc(channel)}" placeholder="@${esc(PLACEHOLDER_CHANNEL)}" aria-describedby="connect-channel-error" autocomplete="off" autocapitalize="off" spellcheck="false"${data.invalid ? ' aria-invalid="true"' : ""}>
        </label>
        <p class="field-error" id="connect-channel-error" data-connect-error>${data.invalid ? esc(t.channelInvalid) : ""}</p>
        <div class="prompt-fold" data-prompt-fold data-open="false">
          <pre class="prompt-text" id="connect-prompt" tabindex="0" aria-label="${esc(t.connectPromptLabel)}"><code data-connect-prompt>${esc(data.prompt)}</code></pre>
          <button type="button" class="prompt-more" data-prompt-toggle aria-expanded="false" aria-controls="connect-prompt">${esc(t.connectShowAll)}</button>
        </div>
        <div class="flow-actions">
          <button type="button" class="btn btn-go btn-lg flow-copy" data-connect-copy data-track="connect-copy" data-track-ext="${esc(ext.id)}">${UI_ICONS.copy}<span data-connect-copy-label>${esc(t.copy)}</span></button>
        </div>
      </div>
    </li>
    <li class="flow-step" data-connect-step="2">
      ${flowMark(2)}
      <div class="flow-body">
        <h3>${esc(t.connectStep2)}</h3>
        <div class="flow-actions flow-chats">${chatButtons}</div>
        <p class="flow-line" data-connect-chat-hint>${esc(t.connectOtherChat)}</p>
      </div>
    </li>
    <li class="flow-step" data-connect-step="3">
      ${flowMark(3)}
      <div class="flow-body">
        ${step3}
      </div>
    </li>
  </ol>
  <p class="visually-hidden" role="status" aria-live="polite" data-connect-status></p>
</section>`
}

// ---------- authors and contributors (P0.4) ----------

export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

/** https://github.com/<login>.png?size=80, or null for anything that is not a GitHub login. */
export function avatarUrl(login: string | undefined): string | null {
  return login && GITHUB_LOGIN.test(login) ? `https://github.com/${login}.png?size=80` : null
}

function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/[\s-]+/).filter(Boolean)
  const letters = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? "?").slice(0, 2)
  return letters.toUpperCase()
}

/**
 * Avatar from GitHub, lazy, over a monogram: if the image fails (no such login, offline), the app
 * hides it and the monogram stays. Decorative (alt=""): the name is always printed next to it.
 */
export function avatarHtml(login: string | undefined, name: string, size: "sm" | "lg" = "sm"): string {
  const url = avatarUrl(login)
  const px = size === "lg" ? 48 : 32
  const img = url ? `<img src="${esc(url)}" alt="" width="${px}" height="${px}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-avatar>` : ""
  return `<span class="avatar avatar-${size}"><span class="avatar-mono" aria-hidden="true">${esc(initials(name))}</span>${img}</span>`
}

function profileUrl(login: string): string {
  return `https://github.com/${login}`
}

export function authorsBlock(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const builtin = ext.kind === "builtin"
  const name = builtin ? t.teamName : ext.author.name
  const login = ext.author.github && GITHUB_LOGIN.test(ext.author.github) ? ext.author.github : undefined
  const href = safeHref(ext.author.url) ?? (login ? profileUrl(login) : null)
  const nameHtml = href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name)
  const sub = login ? `<a class="muted" href="${esc(profileUrl(login))}" target="_blank" rel="noopener">github.com/${esc(login)}</a>` : ""
  const people = (ext.contributors ?? []).filter((c) => GITHUB_LOGIN.test(c))
  const row = people.length
    ? `<ul class="people" role="list">${people
        .map(
          (c) =>
            `<li><a class="person" href="${esc(profileUrl(c))}" target="_blank" rel="noopener" title="${esc(t.githubProfile(c))}">${avatarHtml(c, c)}<span>${esc(c)}</span></a></li>`,
        )
        .join("")}</ul>`
    : `<p class="hint">${esc(t.contributorsNone)}</p>`
  return `<section class="panel authors" aria-labelledby="authors-title">
  <h2 id="authors-title">${esc(t.authorsTitle)}</h2>
  <div class="author-main">${avatarHtml(login, name, "lg")}<div><p class="author-name">${nameHtml}</p>${sub ? `<p class="author-sub">${sub}</p>` : ""}</div></div>
  <h3 class="people-title">${esc(t.contributorsLabel)}</h3>
  ${row}
  <div class="become">
    <p>${esc(t.becomeAuthorText)}</p>
    <a class="btn" href="${esc(docHref("publish-your-version"))}">${esc(t.becomeAuthor)}</a>
  </div>
</section>`
}

// ---------- update history ----------

function changelogEntryHtml(entry: ChangelogEntry, lang: Lang, latest: boolean): string {
  const t = STRINGS[lang]
  const people = entry.by.filter((login) => GITHUB_LOGIN.test(login))
  const by = people
    .map((c) => `<a class="person" href="${esc(profileUrl(c))}" target="_blank" rel="noopener" title="${esc(t.githubProfile(c))}">${avatarHtml(c, c)}<span>${esc(c)}</span></a>`)
    .join("")
  const pr = safeHref(entry.pr)
  return `<li class="release${latest ? " release-latest" : ""}">
    <div class="release-head">
      <span class="release-version">v${esc(entry.version)}</span>${latest ? `<span class="release-pill">${esc(t.changelogLatest)}</span>` : ""}
      <time class="release-date" datetime="${esc(entry.date)}">${esc(t.changelogDate(entry.date))}</time>
    </div>
    <ul class="release-changes">${entry.changes[lang].map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
    <div class="release-by"><span class="muted">${esc(people.length > 1 ? t.changelogByMany : t.changelogBy)}</span>${by}${pr ? `<a class="release-pr" href="${esc(pr)}" target="_blank" rel="noopener">${esc(t.changelogPr)}</a>` : ""}</div>
  </li>`
}

/** What changed in each version and who did it, newest first; nothing when the manifest has no history. */
export function changelogBlock(ext: ExtensionManifest, lang: Lang): string {
  const log = ext.changelog ?? []
  if (log.length === 0) return ""
  const t = STRINGS[lang]
  const [latest, ...older] = log
  return `<section class="panel changelog" id="changelog" aria-labelledby="changelog-title">
  <h2 id="changelog-title" tabindex="-1">${esc(t.changelogTitle)}</h2>
  <ol class="releases" role="list">${changelogEntryHtml(latest!, lang, true)}</ol>
  ${older.length ? `<details class="releases-older"><summary>${esc(t.changelogOlder(older.length))}</summary><ol class="releases" role="list">${older.map((e) => changelogEntryHtml(e, lang, false)).join("")}</ol></details>` : ""}
</section>`
}

// ---------- forks: "your own version" (P0.6) ----------

export function forksOf(registry: RegistryIndex, id: string): ExtensionManifest[] {
  return registry.extensions.filter((e) => e.forked_from === id)
}

export function forksBlock(registry: RegistryIndex, ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const forks = forksOf(registry, ext.id)
  const list = forks.length
    ? `<ul class="fork-list" role="list">${forks
        .map(
          (f) =>
            `<li><a class="fork-item" href="${extHref(f.id)}">${avatarHtml(f.author.github, f.author.name)}<span><strong>${esc(displayName(f, lang))}</strong><span class="muted">${esc(f.author.name)}</span></span></a></li>`,
        )
        .join("")}</ul>`
    : `<p class="hint">${esc(t.forksNone)}</p>`
  const share = ext.forked_from || ext.kind !== "builtin"
    ? COMMUNITY_URL
      ? `<a class="btn" href="${esc(COMMUNITY_URL)}" target="_blank" rel="noopener">${esc(t.shareCommunity)}</a>`
      : `<button type="button" class="btn" disabled>${esc(t.shareCommunity)} <span class="btn-soon">${esc(t.actionSoon)}</span></button>`
    : ""
  return `<section class="panel forks" aria-labelledby="forks-title">
  <h2 id="forks-title">${esc(t.forksTitle)}</h2>
  ${list}
  <p class="fork-actions">
    <button type="button" class="btn" data-dev-open="customize" data-dev-ext="${esc(ext.id)}" data-track="forks-customize" data-track-ext="${esc(ext.id)}">${UI_ICONS.wrench}${esc(t.forksCta)}</button>
    ${extensionDocLink(ext.id, t.devDocs)}
    <a class="btn" href="${esc(docHref("publish-your-version"))}">${esc(t.buildPublishLink)}</a>
    ${share}
  </p>
</section>`
}

// ---------- feedback form (P0.3) ----------

export const FEEDBACK_TYPES = ["idea", "bug", "join_oss"] as const
export type FeedbackType = (typeof FEEDBACK_TYPES)[number]
export const TELEGRAM_PATTERN = /^@?[A-Za-z0-9_]{5,32}$/

export interface FeedbackInput {
  type: FeedbackType
  text: string
  telegram: string
  contact_ok: boolean
  page_url: string
  website: string
}

/** Client-side checks, the same limits as the backend. Returns field → message key. */
export function validateFeedback(input: FeedbackInput): Partial<Record<"type" | "text" | "telegram", "feedbackTextShort" | "feedbackTextLong" | "feedbackTelegramInvalid">> {
  const errors: ReturnType<typeof validateFeedback> = {}
  const text = input.text.trim()
  if (text.length < 10) errors.text = "feedbackTextShort"
  else if (text.length > 2000) errors.text = "feedbackTextLong"
  if (!TELEGRAM_PATTERN.test(input.telegram.trim())) errors.telegram = "feedbackTelegramInvalid"
  return errors
}

/** POST <base>/api/v1/extensions/{id}/feedback; the body the backend expects. */
export function feedbackRequest(base: string, id: string, input: FeedbackInput): { url: string; body: string } {
  const telegram = input.telegram.trim()
  return {
    url: `${base.replace(/\/+$/, "")}/api/v1/extensions/${encodeURIComponent(id)}/feedback`,
    body: JSON.stringify({
      type: input.type,
      text: input.text.trim(),
      telegram: telegram.startsWith("@") ? telegram : `@${telegram}`,
      contact_ok: input.contact_ok,
      page_url: input.page_url,
      website: input.website,
    }),
  }
}

/**
 * "Feedback and ideas" on every extension page. Posts to backend module extension-feedback
 * (FEEDBACK_API_BASE); `website` is a honeypot hidden off screen.
 * TODO(dashboard): the blogs dashboard gets the same form on its extension cards (blogs, after backend#39).
 */
export function renderFeedbackForm(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const name = displayName(ext, lang)
  const radios = FEEDBACK_TYPES.map(
    (type, i) =>
      `<label class="seg-radio"><input type="radio" name="type" value="${type}"${i === 0 ? " checked" : ""}><span>${esc(t.feedbackTypes[type])}</span></label>`,
  ).join("")
  return `<section class="panel feedback" aria-labelledby="feedback-title">
  <h2 id="feedback-title">${esc(t.feedbackTitle)}</h2>
  <p class="hint">${esc(t.feedbackLead(name))}</p>
  <form class="feedback-form" data-feedback-form data-ext="${esc(ext.id)}" data-configured="${FEEDBACK_API_BASE ? "true" : "false"}" novalidate>
    <fieldset class="seg-group">
      <legend>${esc(t.feedbackType)}</legend>
      <div class="seg-radios">${radios}</div>
    </fieldset>
    <label class="field" for="fb-text"><span>${esc(t.feedbackText)}</span>
      <textarea id="fb-text" name="text" rows="5" maxlength="2000" required aria-describedby="fb-text-hint fb-text-error"></textarea>
    </label>
    <p class="hint field-hint" id="fb-text-hint"><span>${esc(t.feedbackTextHint)}</span><span class="counter" data-fb-count>${esc(t.feedbackCounter(0))}</span></p>
    <p class="field-error" id="fb-text-error" data-fb-error="text"></p>
    <label class="field" for="fb-telegram"><span>${esc(t.feedbackTelegram)}</span>
      <input id="fb-telegram" name="telegram" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="@username" aria-describedby="fb-telegram-hint fb-telegram-error">
    </label>
    <p class="hint" id="fb-telegram-hint">${esc(t.feedbackTelegramHint)}</p>
    <p class="field-error" id="fb-telegram-error" data-fb-error="telegram"></p>
    <label class="checkbox"><input type="checkbox" name="contact_ok" checked><span>${esc(t.feedbackContactOk)}</span></label>
    <div class="hp"><label for="fb-website">${esc(t.feedbackHoneypot)}</label><input id="fb-website" name="website" tabindex="-1" autocomplete="off"></div>
    <div class="form-actions"><button type="submit" class="btn btn-primary" data-fb-submit>${esc(t.feedbackSubmit)}</button></div>
    <p class="form-status" data-fb-status role="status" aria-live="polite"></p>
  </form>
</section>`
}

// ---------- "set up with your AI chat" (P0.5) ----------

export interface SetupState {
  tool: AgentTool
  extId: string
  channel: string
}

export const DEFAULT_SETUP_STATE: SetupState = { tool: "claude", extId: "", channel: "" }

/** Prompt, tool tabs, channel field, the 3-step strip, what the chat answers and the settings draft. */
export function renderSetupKit(registry: RegistryIndex, lang: Lang, state: SetupState): string {
  const t = STRINGS[lang]
  const ext = registry.extensions.find((e) => e.id === state.extId) ?? registry.extensions[0]
  if (!ext) return ""
  const guide = guideFor(ext)
  const props = ext.settings?.properties ?? {}
  const hasSettings = Object.keys(props).length > 0
  const prompt = setupPrompt(lang, state.tool, ext, state.channel)
  const tabs = AGENT_TOOLS.map(
    (tool) =>
      `<button type="button" role="tab" class="tab" data-setup-tool="${tool}" aria-selected="${state.tool === tool}" tabindex="${state.tool === tool ? 0 : -1}">${esc(TOOL_NAMES[tool])}</button>`,
  ).join("")
  const strip = t.setupStrip
    .map((label, i) => `<li><span class="strip-icon" aria-hidden="true">${STRIP_ICONS[i] ?? ""}</span><span>${esc(label)}</span></li>`)
    .join(`<li class="strip-arrow" aria-hidden="true">→</li>`)
  const defaults: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(props)) {
    const node = raw as { default?: unknown; type?: string; items?: { enum?: unknown[]; oneOf?: { const?: unknown }[] } }
    if (node.default !== undefined) defaults[key] = node.default
    else if (node.type === "array") defaults[key] = (node.items?.enum ?? node.items?.oneOf?.map((o) => o.const) ?? []).slice(0, 2)
  }
  const show = hasSettings
    ? `<figure class="card-preview setup-json"><figcaption class="hint">${esc(t.setupJsonCaption)}</figcaption>${copyBlock(JSON.stringify(defaults, null, 2), lang)}</figure>`
    : `<figure class="card-preview setup-steps"><figcaption class="hint">${esc(t.setupStepsCaption)}</figcaption><ol class="steps steps-compact">${guide.steps.map((s) => `<li>${esc(s[lang])}</li>`).join("")}</ol></figure>`
  return `<div class="devkit" data-setupkit>
  <div class="devkit-controls">
    <label class="field grow"><span>${esc(t.setupChannelLabel)}</span><input class="mini-input" data-setup-channel value="${esc(state.channel)}" placeholder="@${esc(PLACEHOLDER_CHANNEL)}" autocomplete="off" spellcheck="false"></label>
  </div>
  <div class="tabs" role="tablist" aria-label="AI">${tabs}</div>
  <div class="prompt-box" role="tabpanel">
    <pre class="prompt-text" tabindex="0" aria-label="${esc(t.promptLabel)}"><code data-dev-prompt>${esc(prompt)}</code></pre>
    <button type="button" class="btn btn-primary btn-big copy-main" data-copy-prompt>${esc(t.copy)}</button>
  </div>
  <ol class="strip" role="list">${strip}</ol>
  <div class="devkit-show">
    ${show}
  </div>
  <details class="what-ai">
    <summary>${esc(t.setupWhatAi)}</summary>
    <ol>${t.setupWhatAiSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    <p class="hint">${esc(t.setupReadOnly)}</p>
    <p class="hint muted">${esc(t.devNpmNote)}</p>
  </details>
</div>`
}

export function renderSetupModalBody(registry: RegistryIndex, lang: Lang, state: SetupState): string {
  const t = STRINGS[lang]
  const ext = registry.extensions.find((e) => e.id === state.extId) ?? registry.extensions[0]
  const name = ext ? displayName(ext, lang) : ""
  return `<div class="modal-head">
  <h2 id="dev-modal-title">${esc(t.setupTitle(name))}</h2>
  <button type="button" class="icon-btn" data-dev-close aria-label="${esc(t.devClose)}">${UI_ICONS.close}</button>
</div>
<p class="hint modal-lead">${esc(t.setupLead)}</p>
${renderSetupKit(registry, lang, state)}`
}

// ---------- build-your-own page ----------

export const MCP_COMMAND = MCP_COMMANDS.claude

export function renderBuild(lang: Lang, registry?: RegistryIndex, state: DevModalState = DEFAULT_DEV_STATE): string {
  const t = STRINGS[lang]
  const steps = t.buildSteps
    .map((s, i) => `<li class="step"><span class="step-n" aria-hidden="true">${i + 1}</span><div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></div></li>`)
    .join("")
  const manifest = `id: post-digest
name: Дайджест постов
description:
  ru: Еженедельная подборка лучших постов канала на почту подписчикам.
  en: A weekly email digest of the channel's best posts.
author:
  name: Your Name
  url: https://example.com
kind: service
categories: [content]
scopes: [posts:read, channel:read]
homepage: https://example.com
license: MIT
status: beta`
  const kit = registry ? `<section class="panel build-centered" aria-labelledby="kit-title"><h2 id="kit-title" class="visually-hidden">${esc(t.promptLabel)}</h2>${renderDevKit(registry, lang, state)}</section>` : ""
  return `<a class="back" href="#/">${esc(t.back)}</a>
<section class="hero">
  <h1 tabindex="-1">${esc(t.devModalTitle)}</h1>
  <p class="lead">${esc(t.buildLead)}</p>
</section>
${kit}
<details class="panel manual build-centered">
  <summary>${esc(t.buildManual)}</summary>
  <p>${esc(t.buildMcpText)}</p>
  ${copyBlock(MCP_COMMAND, lang)}
  <ol class="build-steps" role="list">${steps}</ol>
  <h3>extension.yaml</h3>
  ${copyBlock(manifest, lang)}
  <p class="links">
    <a href="${esc(docHref("start-here"))}">${esc(t.startHereLink)}</a>
    <a href="${esc(docHref("extensions"))}">${esc(t.extensionsIndexLink)}</a>
    <a href="${esc(docHref("extension-guide"))}">${esc(t.buildGuideLink)}</a>
    <a href="${esc(docHref("mcp"))}">${esc(t.buildDocsLink)}</a>
    <a href="${esc(docHref("agents"))}">AGENTS.md</a>
    <a href="${esc(docHref("publish-your-version"))}">${esc(t.buildPublishLink)}</a>
    <a href="${esc(docHref("index"))}">${esc(t.docsLink)}</a>
  </p>
</details>`
}

// ---------- developer kit (modal and build page) ----------

export interface DevModalState {
  mode: PromptMode
  tool: AgentTool
  /** id typed for a new extension. */
  newId: string
  /** extension being customized. */
  extId: string
}

export const DEFAULT_DEV_STATE: DevModalState = { mode: "new", tool: "claude", newId: "my-extension", extId: "" }

const STRIP_ICONS = [UI_ICONS.paste, UI_ICONS.sparkle, UI_ICONS.pr]

/** Prompt, tool tabs, mode toggle, the 3-step strip, a terminal preview and a card preview. */
export function renderDevKit(registry: RegistryIndex, lang: Lang, state: DevModalState): string {
  const t = STRINGS[lang]
  const ext = registry.extensions.find((e) => e.id === state.extId) ?? registry.extensions[0]
  const customize = state.mode === "customize" && ext !== undefined
  const typed = customize ? customizeId(ext) : state.newId
  const valid = ID_PATTERN.test(typed)
  const id = valid ? typed : "my-extension"
  const prompt = devPrompt(lang, state.tool, customize ? "customize" : "new", id, customize ? ext : undefined)

  const tabs = AGENT_TOOLS.map(
    (tool) =>
      `<button type="button" role="tab" class="tab" data-dev-tool="${tool}" aria-selected="${state.tool === tool}" tabindex="${state.tool === tool ? 0 : -1}">${esc(TOOL_NAMES[tool])}</button>`,
  ).join("")
  const toggle = (mode: PromptMode, label: string) =>
    `<button type="button" class="toggle-btn" data-dev-mode="${mode}" aria-pressed="${state.mode === mode}">${esc(label)}</button>`
  const options = sortExtensions(registry.extensions, lang)
    .map((e) => `<option value="${esc(e.id)}"${e.id === ext?.id ? " selected" : ""}>${esc(displayName(e, lang))}</option>`)
    .join("")
  const control = customize
    ? `<select class="mini-input" data-dev-ext-select aria-label="${esc(t.devExtLabel)}">${options}</select>`
    : `<input class="mini-input" data-dev-id value="${esc(state.newId)}" aria-label="${esc(t.devIdLabel)}" autocomplete="off" spellcheck="false"${valid ? "" : ' aria-invalid="true"'}>`

  const preview: ExtensionManifest = customize && ext.repo
    ? ext
    : {
        id,
        name: customize ? `${displayName(ext, lang)} +` : id,
        description: { ru: t.devCardDesc, en: t.devCardDesc },
        author: { name: t.devYou },
        kind: "service",
        categories: customize ? ext.categories : ["content"],
        status: "beta",
      }
  const terminal = t.devTerminal(id)
    .map((line, i) => `<div class="term-line" style="--i:${i}"><span class="${line.ok ? "ok" : "arrow"}">${line.ok ? UI_ICONS.check : UI_ICONS.arrow}</span>${esc(line.text)}</div>`)
    .join("")
  const strip = t.devStrip
    .map((label, i) => `<li><span class="strip-icon" aria-hidden="true">${STRIP_ICONS[i] ?? ""}</span><span>${esc(label)}</span></li>`)
    .join(`<li class="strip-arrow" aria-hidden="true">→</li>`)

  return `<div class="devkit" data-devkit>
  ${renderQuickstart(lang, docHref("rfc-0002"))}
  <div class="devkit-controls">
    <div class="toggle" role="group" aria-label="${esc(t.devModalTitle)}">${toggle("new", t.devTabNew)}${toggle("customize", t.devTabCustomize)}</div>
    ${control}
  </div>
  <div class="tabs" role="tablist" aria-label="AI">${tabs}</div>
  <div class="prompt-box" role="tabpanel">
    <pre class="prompt-text" tabindex="0" aria-label="${esc(t.promptLabel)}"><code data-dev-prompt>${esc(prompt)}</code></pre>
    <button type="button" class="btn btn-primary btn-big copy-main" data-copy-prompt>${esc(t.copy)}</button>
  </div>
  <ol class="strip" role="list">${strip}</ol>
  <div class="devkit-show">
    <figure class="terminal" aria-label="${esc(t.devTerminalLabel)}">
      <div class="term-bar" aria-hidden="true"><i></i><i></i><i></i><span>${esc(TOOL_NAMES[state.tool])}</span></div>
      ${terminal}
    </figure>
    <figure class="card-preview">
      <figcaption class="hint">${esc(t.devCardCaption)}</figcaption>
      <ul class="grid single" role="list">${renderCard(preview, lang).replace(/href="#\/ext\/[^"]*"( tabindex="-1")?/g, 'href="#/build" tabindex="-1"')}</ul>
    </figure>
  </div>
  <details class="what-ai">
    <summary>${esc(t.devWhatAi)}</summary>
    <ol>${t.devWhatAiSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    <p class="hint">${esc(t.devNoAi)} <code>${esc(customize && !ext.repo ? FORK_COMMAND(id, ext.id) : CREATE_COMMAND(id))}</code></p>
    ${customize ? `<p class="hint"><a href="${esc(docHref("publish-your-version"))}">${esc(t.buildPublishLink)}</a></p>` : ""}
    <p class="hint muted">${esc(t.devNpmNote)}</p>
  </details>
</div>`
}

export function renderDevModalBody(registry: RegistryIndex, lang: Lang, state: DevModalState): string {
  const t = STRINGS[lang]
  return `<div class="modal-head">
  <h2 id="dev-modal-title">${esc(t.devModalTitle)}</h2>
  <button type="button" class="icon-btn" data-dev-close aria-label="${esc(t.devClose)}">${UI_ICONS.close}</button>
</div>
${renderDevKit(registry, lang, state)}`
}
