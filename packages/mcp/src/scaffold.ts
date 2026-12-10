import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { isAbsolute, join, relative } from "node:path"
import { validateManifestText } from "@seomeow/registry"
import { EXTENSION_SCOPES, type ExtensionManifest } from "@seomeow/sdk"
import { type Document, parseDocument } from "yaml"

export interface ScaffoldOptions {
  /** Absolute path; must not exist or be empty. */
  directory: string
  id: string
  name: string
  descriptionRu?: string
  descriptionEn?: string
  authorName?: string
  authorUrl?: string
  /** GitHub login of the author, without @. */
  authorGithub?: string
  kind?: "service" | "widget"
  /**
   * Start from a catalog extension (`create-seomeow-extension --from <id>`): its name, description,
   * categories, sources, scopes, icon and settings schema are copied into the new manifest, which gets
   * `forked_from: <its id>`. A builtin becomes a `service` (only SeoMeow ships builtins).
   */
  from?: ExtensionManifest
  /** Directory with the template (templates/extension). */
  templateDir: string
  /** Version spec for @seomeow/sdk in the new package.json, e.g. `file:/abs/packages/sdk` before npm publish. */
  sdkDependency?: string
}

export interface ScaffoldResult {
  directory: string
  files: string[]
  manifestErrors: string[]
}

const TEMPLATE_ID = "my-extension"
const SKIP = new Set(["node_modules", "dist", ".DS_Store", ".data", ".wrangler", ".vercel"])
const TEXT_FILES = /\.(?:js|mjs|ts|json|md|ya?ml|txt|example)$|^\.gitignore$/

export class ScaffoldError extends Error {}

/** Sets `key` right after `after` in the top-level map (doc.set would append it at the end). */
function setAfter(doc: Document, key: string, value: unknown, after: string): void {
  doc.delete(key)
  const map = doc.contents as { items?: { key: unknown }[] } | null
  const items = map?.items
  const index = items?.findIndex((pair) => String((pair.key as { value?: unknown })?.value ?? pair.key) === after) ?? -1
  if (!items || index < 0) return void doc.set(key, value)
  items.splice(index + 1, 0, doc.createPair(key, value) as { key: unknown })
}

/** Default id and name for a version of `from`: my-<id> and "<name> (my version)". */
export function forkDefaults(from: ExtensionManifest): { id: string; name: string } {
  const id = `my-${from.id}`.slice(0, 50).replace(/-+$/, "")
  const suffix = " (моя версия)"
  return { id, name: `${from.name.slice(0, 60 - suffix.length)}${suffix}` }
}

function listFiles(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (SKIP.has(entry)) return []
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? listFiles(path, base) : [relative(base, path)]
  })
}

export function scaffoldExtension(options: ScaffoldOptions): ScaffoldResult {
  const { directory, id, templateDir } = options
  if (!isAbsolute(directory)) throw new ScaffoldError(`directory must be an absolute path, got "${directory}"`)
  if (!/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(id)) {
    throw new ScaffoldError(`id "${id}" is invalid: use lowercase letters, digits and hyphens (1-50 chars)`)
  }
  if (options.from?.id === id) {
    throw new ScaffoldError(`the new id must differ from "${id}": pick your own, e.g. ${forkDefaults(options.from).id}`)
  }
  if (!existsSync(templateDir)) throw new ScaffoldError(`template not found at ${templateDir}`)
  if (existsSync(directory) && readdirSync(directory).length > 0) {
    throw new ScaffoldError(`${directory} is not empty; choose a new or empty directory`)
  }

  mkdirSync(directory, { recursive: true })
  cpSync(templateDir, directory, {
    recursive: true,
    filter: (src) => !SKIP.has(src.split(/[\\/]/).pop() ?? ""),
  })

  // npm drops .gitignore from published packages, so the template ships it as "gitignore".
  if (existsSync(join(directory, "gitignore"))) renameSync(join(directory, "gitignore"), join(directory, ".gitignore"))

  const files = listFiles(directory).sort()
  for (const file of files) {
    const name = file.split(/[\\/]/).pop() ?? file
    if (!TEXT_FILES.test(name) || file === "extension.yaml") continue
    const path = join(directory, file)
    const text = readFileSync(path, "utf8")
    if (text.includes(TEMPLATE_ID)) writeFileSync(path, text.replaceAll(TEMPLATE_ID, id))
  }

  const packagePath = join(directory, "package.json")
  if (existsSync(packagePath) && options.sdkDependency) {
    const pkg = JSON.parse(readFileSync(packagePath, "utf8")) as { dependencies?: Record<string, string> }
    pkg.dependencies = { ...pkg.dependencies, "@seomeow/sdk": options.sdkDependency }
    writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`)
  }

  // Edit the manifest through the YAML document to keep its comments.
  const manifestPath = join(directory, "extension.yaml")
  const doc = parseDocument(readFileSync(manifestPath, "utf8"))
  doc.set("id", id)
  doc.set("name", options.name)
  if (options.descriptionRu) doc.setIn(["description", "ru"], options.descriptionRu)
  if (options.descriptionEn) doc.setIn(["description", "en"], options.descriptionEn)
  if (options.authorName) doc.setIn(["author", "name"], options.authorName)
  if (options.authorUrl) doc.setIn(["author", "url"], options.authorUrl)
  if (options.authorGithub) doc.setIn(["author", "github"], options.authorGithub.replace(/^@/, ""))
  const from = options.from
  if (from) {
    if (!options.descriptionRu) doc.setIn(["description", "ru"], from.description.ru)
    if (!options.descriptionEn) doc.setIn(["description", "en"], from.description.en)
    setAfter(doc, "forked_from", from.id, "author")
    if (from.icon) setAfter(doc, "icon", from.icon, "name")
    doc.set("categories", [...from.categories])
    if (from.sources?.length) doc.set("sources", [...from.sources])
    const template = (doc.get("scopes") as { toJSON?: () => unknown } | undefined)?.toJSON?.()
    const wanted = new Set([...(Array.isArray(template) ? (template as string[]) : []), ...(from.scopes ?? [])])
    doc.set("scopes", EXTENSION_SCOPES.filter((scope) => wanted.has(scope)))
    if (from.settings) setAfter(doc, "settings", from.settings, "events")
  }
  const kind = options.kind ?? (from?.kind === "widget" ? "widget" : undefined)
  if (kind) doc.set("kind", kind)
  const repo = String(doc.get("repo") ?? "")
  if (repo.endsWith(`/${TEMPLATE_ID}`)) doc.set("repo", repo.replace(new RegExp(`/${TEMPLATE_ID}$`), `/${id}`))
  if (kind === "widget") {
    doc.delete("events")
    doc.delete("endpoints")
    doc.set("scopes", ["posts:read", "channel:read"])
    if (!from) doc.set("categories", ["embed"])
  }
  const manifestText = doc.toString()
  writeFileSync(manifestPath, manifestText)

  return { directory, files, manifestErrors: validateManifestText(manifestText).errors }
}
