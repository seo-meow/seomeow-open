import { channelBaseUrl, type ExtensionManifest } from "@seomeow/sdk"
import { displayName, guideFor } from "../../../site/src/guides.js"

/**
 * What get_extension_setup returns: the same "how to connect" flow the marketplace page shows,
 * plus the settings schema and its defaults, so an AI chat can walk a channel owner through it.
 * Today the owner applies settings in the dashboard: MCP has no write access to a channel yet.
 */

type Lang = "ru" | "en"

type JsonObject = Record<string, unknown>

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {}
}

/**
 * Defaults from a settings schema (nested objects included). With `allFields`, fields without a
 * default appear too, as null, so the result also lists every field name.
 */
export function settingsDefaults(schema: ExtensionManifest["settings"], allFields = false): JsonObject {
  const out: JsonObject = {}
  for (const [key, raw] of Object.entries(asObject(schema?.properties))) {
    const node = asObject(raw)
    if (node.type === "object" && node.properties) {
      const nested = settingsDefaults(node as ExtensionManifest["settings"], allFields)
      if (allFields || Object.keys(nested).length > 0) out[key] = nested
    } else if (node.default !== undefined) out[key] = node.default
    else if (allFields) out[key] = null
  }
  return out
}

function blogBase(channel: string | undefined): string | null {
  if (!channel) return null
  try {
    return channelBaseUrl(channel)
  } catch {
    return null
  }
}

const HOW: Record<string, Record<Lang, string>> = {
  auto: { ru: "Уже работает для каждого подключённого канала, включать не нужно.", en: "Already works for every connected channel; nothing to turn on." },
  dashboard: { ru: "Включается в личном кабинете SeoMeow.", en: "Turned on in the SeoMeow dashboard." },
  manual: { ru: "Подключается по шагам ниже.", en: "Connected with the steps below." },
  soon: { ru: "Ещё в разработке: включить пока нельзя, настройки можно подготовить заранее.", en: "Still in development: it cannot be turned on yet, but settings can be prepared." },
}

export function extensionSetup(ext: ExtensionManifest, { channel, lang = "ru" }: { channel?: string; lang?: Lang } = {}) {
  const guide = guideFor(ext)
  const blog = blogBase(channel)
  const dashboard = `${blog ?? "https://<channel>.seomeow.com"}/dashboard/extensions`
  const ru = lang === "ru"
  const hasSettings = Boolean(ext.settings && Object.keys(asObject(ext.settings.properties)).length > 0)
  const next: string[] = []
  if (guide.mode === "soon") {
    next.push(ru ? "Скажи владельцу, что расширение ещё в разработке, и покажи, что оно даст." : "Tell the owner the extension is still in development and what it will give.")
  } else if (guide.mode === "auto") {
    next.push(ru ? "Проверь результат по ссылкам на блоге (channel_links), если они есть." : "Check the result with the blog links (channel_links), if any.")
  } else {
    next.push(ru ? `Проведи владельца по шагам; кабинет: ${dashboard}.` : `Walk the owner through the steps; dashboard: ${dashboard}.`)
  }
  if (hasSettings) {
    next.push(
      ru
        ? "Спроси владельца о целях, предложи значения настроек, проверь их тулом draft_extension_settings и покажи готовый JSON."
        : "Ask the owner about their goals, propose setting values, check them with draft_extension_settings and show the final JSON.",
    )
  }
  next.push(
    ru
      ? "Ничего не меняй сам: MCP пока только читает. Владелец сохраняет настройки в кабинете."
      : "Change nothing yourself: MCP is read-only for now. The owner saves the settings in the dashboard.",
  )
  return {
    id: ext.id,
    name: displayName(ext, lang),
    status: ext.status,
    how: guide.mode,
    summary: guide.modeLabel?.[lang] ?? HOW[guide.mode]?.[lang] ?? "",
    steps: guide.steps.map((s) => s[lang]),
    note: guide.note?.[lang] ?? null,
    action: guide.action ? { label: guide.action.label[lang], url: guide.action.href } : null,
    channel_links: blog ? (guide.channelLinks ?? []).map((l) => ({ label: l.label[lang], url: `${blog}${l.path}` })) : [],
    dashboard_url: guide.mode === "soon" || guide.mode === "auto" ? null : dashboard,
    can_change_via_mcp: false,
    settings_schema: hasSettings ? ext.settings : null,
    default_settings: hasSettings ? settingsDefaults(ext.settings) : null,
    next_steps: next,
  }
}
