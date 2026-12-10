import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import registryIndex from "@seomeow/registry/index.json" with { type: "json" }
import type { ExtensionManifest, RegistryIndex } from "@seomeow/sdk"
import { forkDefaults, scaffoldExtension } from "../../mcp/src/scaffold.js"

export const USAGE = `Usage: npx create-seomeow-extension <id> [directory] [options]
       npx create-seomeow-extension [id] --from <catalog-id> [options]

  <id>             extension id: lowercase letters, digits and hyphens (e.g. post-digest)
  [directory]      where to create it (default: ./<id>)

Options:
  --template <name>    service (default): webhook service on Node
                       block: blog blocks with a live preview on a real SeoMeow blog
                       (npm run dev), deployable to Cloudflare Workers or Vercel
  --from <id>          start from a catalog extension (e.g. rss): copies its manifest,
                       sets forked_from, default id my-<id>
  --name <text>        display name (default: the id)
  --kind <kind>        service (default) or widget
  --author <name>      author or company (default with --from: git config user.name)
  --github <login>     your GitHub login, shown as the author avatar in the catalog
  --author-url <url>   author website (https)
  --no-install         skip npm install and npm test
  -h, --help           show this help
`

export interface CliIo {
  cwd: string
  log: (line: string) => void
  error: (line: string) => void
  /** Runs a command in a directory; returns the exit code. Injected so tests never run npm. */
  run: (command: string, args: string[], cwd: string) => number
  templateDir: string
  /** templates/block-starter (or dist/template-block in the published package). */
  blockTemplateDir?: string
  sdkDependency?: string
  /** Catalog for --from. Default: registry/index.json bundled at build time. */
  registry?: RegistryIndex
  /** Reads a git config value (user.name); injected so tests never read the real config. */
  gitConfig?: (key: string) => string | undefined
}

export const defaultGitConfig: NonNullable<CliIo["gitConfig"]> = (key) => {
  const result = spawnSync("git", ["config", "--get", key], { encoding: "utf8" })
  const value = result.status === 0 ? result.stdout.trim() : ""
  return value || undefined
}

export const defaultRun: CliIo["run"] = (command, args, cwd) =>
  spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" }).status ?? 1

/** Zero-config: scaffold, validate the manifest, create .env with a random secret, install, test. */
export function main(argv: string[], io: CliIo): number {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        name: { type: "string" },
        kind: { type: "string" },
        author: { type: "string" },
        github: { type: "string" },
        from: { type: "string" },
        template: { type: "string" },
        "author-url": { type: "string" },
        install: { type: "boolean", default: true },
        "no-install": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    })
  } catch (error) {
    io.error(String((error as Error).message))
    io.error(USAGE)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.log(USAGE)
    return 0
  }
  let from: ExtensionManifest | undefined
  if (values.from !== undefined) {
    const catalog = io.registry ?? (registryIndex as RegistryIndex)
    from = catalog.extensions.find((e) => e.id === values.from)
    if (!from) {
      io.error(`No extension "${values.from}" in the catalog. Known ids: ${catalog.extensions.map((e) => e.id).join(", ")}`)
      return 2
    }
  }
  const id = positionals[0] ?? (from ? forkDefaults(from).id : undefined)
  if (!id) {
    io.error("Missing extension id.\n")
    io.error(USAGE)
    return 2
  }
  if (values.github !== undefined && !/^@?[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(values.github)) {
    io.error(`--github must be a GitHub login, got "${values.github}"`)
    return 2
  }
  const template = values.template ?? "service"
  if (template !== "service" && template !== "block") {
    io.error(`--template must be service or block, got "${template}"`)
    return 2
  }
  const block = template === "block"
  if (block && from) {
    io.error("--template block starts a new project; it cannot be combined with --from")
    return 2
  }
  if (block && !io.blockTemplateDir) {
    io.error("The block template is not available in this build.")
    return 1
  }
  const kind = block ? "widget" : (values.kind ?? "service")
  if (kind !== "service" && kind !== "widget") {
    io.error(`--kind must be service or widget, got "${kind}"`)
    return 2
  }
  const directory = resolve(io.cwd, positionals[1] ?? id)
  let result
  try {
    result = scaffoldExtension({
      directory,
      id,
      name: values.name ?? (from ? forkDefaults(from).name : id),
      kind: !block && values.kind === undefined && from ? undefined : kind,
      authorName: values.author ?? (from ? (io.gitConfig ?? defaultGitConfig)("user.name") : undefined),
      authorUrl: values["author-url"],
      authorGithub: values.github,
      from,
      templateDir: block ? io.blockTemplateDir! : io.templateDir,
      sdkDependency: block ? undefined : io.sdkDependency,
    })
  } catch (error) {
    io.error(`Could not create the extension: ${(error as Error).message}`)
    return 1
  }

  // Ready to run: a local .env with a random webhook secret.
  const example = join(directory, ".env.example")
  const env = join(directory, ".env")
  if (existsSync(example) && !existsSync(env)) {
    copyFileSync(example, env)
    const secret = randomBytes(24).toString("hex")
    writeFileSync(env, readFileSync(env, "utf8").replace(/^SEOMEOW_WEBHOOK_SECRET=.*$/m, `SEOMEOW_WEBHOOK_SECRET=${secret}`))
  }

  io.log(`Created ${directory} (${result.files.length} files).`)
  if (from) io.log(`[ok] started from "${from.name}" (${from.id}): extension.yaml has forked_from: ${from.id}`)
  if (result.manifestErrors.length === 0) io.log("[ok] extension.yaml passes the validator")
  else {
    io.log("extension.yaml needs fixes:")
    for (const e of result.manifestErrors) io.log(`  - ${e}`)
  }

  const install = values.install && !values["no-install"]
  if (install && block) {
    // The block starter has no dependencies: tests run right away.
    if (io.run("npm", ["test"], directory) !== 0) {
      io.error("Tests failed. See the output above.")
      return 1
    }
    io.log("[ok] npm test")
  } else if (install) {
    if (io.run("npm", ["install", "--no-audit", "--no-fund"], directory) !== 0) {
      io.error("npm install failed. Fix the error above, then run npm install && npm test in the project.")
      return 1
    }
    if (io.run("npm", ["test"], directory) !== 0) {
      io.error("Tests failed. See the output above.")
      return 1
    }
    io.log("[ok] npm install, npm test")
  }

  const rel = positionals[1] ?? id
  if (block) {
    io.log(
      [
        "",
        "Next:",
        `  cd ${rel}`,
        "  npm run dev                                # a real SeoMeow blog with your blocks: http://localhost:4300",
        "  npm run dev -- --channel <username>        # any public SeoMeow channel",
        "  npm run dev:offline                        # no network: made-up demo channel",
        "",
        "Blocks live in src/blocks/*.js: save a file and the preview reloads it.",
        "Deploy: npm run deploy:cloudflare, or import the folder in Vercel. See README.md.",
        `To list it in the catalog: open a PR with registry/extensions/${id}/extension.yaml`,
        "to https://github.com/seo-meow/seomeow-open (commits with git commit -s).",
      ].join("\n"),
    )
    return 0
  }
  const share = from
    ? [
        "",
        `This is your version of "${from.name}". To release it for others: deploy it, set status: beta,`,
        "open the PR above, and after review it gets the verified badge. Guide: docs/publish-your-version.md.",
      ]
    : []
  io.log(
    [
      "",
      "Next:",
      `  cd ${rel}`,
      ...(install ? [] : ["  npm install && npm test"]),
      "  npm start                                  # dev server on http://localhost:3000",
      "  npm run send-test-event -- 42-test         # in a second terminal, expect 200",
      "",
      "Logic goes into onEvent in src/server.js.",
      `To list it in the catalog: open a PR with registry/extensions/${id}/extension.yaml`,
      "to https://github.com/seo-meow/seomeow-open (commits with git commit -s).",
      ...share,
    ].join("\n"),
  )
  return 0
}
