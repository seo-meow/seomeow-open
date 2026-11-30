import type { ExtensionManifest } from "@seomeow/sdk"
import { displayName } from "./guides.js"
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
const REPO = REPO_URL.replace(/^https:\/\//, "")

export type PromptMode = "new" | "customize"
export const MAX_PROMPT_LINES = 12

/** id for "customize": the extension's own id when it has a public repo, else a new id next to it. */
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
        ? `Код «${name}» закрыт, поэтому делаем своё расширение рядом. ${scaffold}`
        : `The code of "${name}" is closed, so we build our own extension next to it. ${scaffold}`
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
  const rules = ru ? `Правила репозитория: ${REPO}/blob/main/AGENTS.md` : `Repository rules: ${REPO}/blob/main/AGENTS.md`
  return [head, ...steps.map((s, i) => `${i + 1}. ${s}`), rules].join("\n")
}
