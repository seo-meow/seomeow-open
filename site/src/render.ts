import type { ExtensionManifest } from "@seomeow/sdk"
import { channelBaseUrl } from "@seomeow/sdk"
import { esc, iconTile, previewHtml, type RegistryIndex, renderCard, sortExtensions, TOPICS, UI_ICONS } from "./catalog.js"
import { embedSnippet } from "../../packages/mcp/src/snippet.js"
import {
  AGENT_TOOLS,
  type AgentTool,
  CREATE_COMMAND,
  customizeId,
  devPrompt,
  ID_PATTERN,
  MCP_COMMANDS,
  type PromptMode,
  TOOL_NAMES,
} from "./devprompt.js"
import { displayName, type Guide, guideFor } from "./guides.js"
import {
  CATEGORY_NAMES,
  type Lang,
  PRICING_NAMES,
  REPO_URL,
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

export const DEFAULT_CHANNEL = "Alexandr_Palchikov"

function safeHref(url: string | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null
}

export function manifestUrl(id: string): string {
  return `${REPO_URL}/blob/main/registry/extensions/${encodeURIComponent(id)}/extension.yaml`
}

function badges(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const parts = [`<span class="pill status-${esc(ext.status)}">${esc(STATUS_NAMES[lang][ext.status])}</span>`]
  if (ext.pricing) parts.push(`<span class="pill pill-paid">${esc(PRICING_NAMES[lang][ext.pricing])}</span>`)
  parts.push(`<span class="by">${ext.kind === "builtin" ? `SeoMeow · ${esc(t.builtinLabel)}` : esc(ext.author.name)}</span>`)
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
  const rows: [string, string][] = [
    ["id", `<code>${esc(ext.id)}</code>`],
    [t.devKind, `<code>${esc(ext.kind)}</code> <span class="muted">${esc(t.kindNames[ext.kind])}</span>`],
    [t.devScopes, list(ext.scopes, SCOPE_NAMES[lang])],
    [t.devEvents, list(ext.events)],
    [t.devSources, list(ext.sources)],
    [t.devLicense, ext.license ? `<code>${esc(ext.license)}</code>` : `<span class="muted">${esc(t.devNone)}</span>`],
    [t.devManifest, link(manifestUrl(ext.id))],
    [t.devRepo, link(ext.repo)],
    [t.devHomepage, link(ext.homepage)],
    ...notes.map((n): [string, string] => [n.label[lang], esc(n.text[lang])]),
  ]
  return `<details class="panel dev">
  <summary><span>${esc(t.forDevelopers)}</span> <span class="muted">${esc(t.devSummary)}</span></summary>
  <dl class="dev-table">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
  ${copyBlock(JSON.stringify(ext, null, 2), lang)}
</details>`
}

export function renderDetail(registry: RegistryIndex, id: string, lang: Lang): string {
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
      ? `<p><a class="btn btn-primary" href="${esc(guide.action.href)}" target="_blank" rel="noopener">${esc(guide.action.label[lang])}</a></p>`
      : `<p><button type="button" class="btn btn-primary" disabled data-action-soon>${esc(guide.action.label[lang])} <span class="btn-soon">${esc(t.actionSoon)}</span></button></p>`
  const steps = guide.steps.map((s) => `<li>${esc(s[lang])}</li>`).join("")
  const widget =
    guide.widget === "embed" ? embedBlock(lang) : guide.widget === "settings-preview" ? renderSettingsPreview(ext, lang) : ""

  return `<a class="back" href="#/">${esc(t.back)}</a>
<article class="detail" data-detail-id="${esc(ext.id)}">
  <header class="detail-head">
    ${iconTile(ext, "lg")}
    <div class="detail-titles">
      <h1 tabindex="-1">${esc(name)}${ext.kind === "builtin" ? `<span class="verified" title="${esc(t.bySeoMeow)}">${UI_ICONS.verified}<span class="visually-hidden">, ${esc(t.bySeoMeow)}</span></span>` : ""}</h1>
      ${badges(ext, lang)}
    </div>
    <button type="button" class="btn detail-dev" data-dev-open="customize" data-dev-ext="${esc(ext.id)}">${UI_ICONS.wrench}${esc(t.devCustomize)}</button>
  </header>
  <div class="detail-media">${previewHtml(ext, lang, true)}</div>
  <section class="panel">
    <h2>${esc(t.whatItGives)}</h2>
    <p class="big">${esc(ext.description[lang])}</p>
    <div class="chips">${cats}</div>
  </section>
  <section class="panel connect connect-${guide.mode}">
    <h2>${esc(t.howToConnect)}</h2>
    <p class="mode"><span class="mode-dot" aria-hidden="true"></span>${esc(modeLabel(guide, lang))}</p>
    <ol class="steps">${steps}</ol>
    ${guide.note ? `<p class="note">${esc(guide.note[lang])}</p>` : ""}
    ${action}
    ${channelLinksBlock(guide, lang)}
  </section>
  ${widget}
  ${devBlock(ext, lang)}
</article>`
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
  const kit = registry ? `<section class="panel" aria-labelledby="kit-title"><h2 id="kit-title" class="visually-hidden">${esc(t.promptLabel)}</h2>${renderDevKit(registry, lang, state)}</section>` : ""
  return `<a class="back" href="#/">${esc(t.back)}</a>
<section class="hero">
  <h1 tabindex="-1">${esc(t.devModalTitle)}</h1>
  <p class="lead">${esc(t.buildLead)}</p>
</section>
${kit}
<details class="panel manual">
  <summary>${esc(t.buildManual)}</summary>
  <p>${esc(t.buildMcpText)}</p>
  ${copyBlock(MCP_COMMAND, lang)}
  <ol class="build-steps" role="list">${steps}</ol>
  <h3>extension.yaml</h3>
  ${copyBlock(manifest, lang)}
  <p class="links">
    <a href="${REPO_URL}/blob/main/templates/extension/README.md" target="_blank" rel="noopener">${esc(t.buildGuideLink)}</a>
    <a href="${REPO_URL}/blob/main/docs/mcp.md" target="_blank" rel="noopener">${esc(t.buildDocsLink)}</a>
    <a href="${REPO_URL}/blob/main/AGENTS.md" target="_blank" rel="noopener">AGENTS.md</a>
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
      <ul class="grid single" role="list">${renderCard(preview, lang).replace(/href="[^"]*"/, 'href="#/build" tabindex="-1"')}</ul>
    </figure>
  </div>
  <details class="what-ai">
    <summary>${esc(t.devWhatAi)}</summary>
    <ol>${t.devWhatAiSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
    <p class="hint">${esc(t.devNoAi)} <code>${esc(CREATE_COMMAND(id))}</code></p>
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
