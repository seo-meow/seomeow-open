import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { defaultRun, main } from "./cli.js"

const here = dirname(fileURLToPath(import.meta.url))

/** dist/template in the published package; templates/extension when run from the repo. */
function findTemplateDir(): string {
  const candidates = [join(here, "template"), join(here, "..", "..", "..", "templates", "extension")]
  return candidates.find((dir) => existsSync(join(dir, "extension.yaml"))) ?? candidates[0]!
}

/** dist/template-block in the published package; templates/block-starter when run from the repo. */
function findBlockTemplateDir(): string | undefined {
  const candidates = [join(here, "template-block"), join(here, "..", "..", "..", "templates", "block-starter")]
  return candidates.find((dir) => existsSync(join(dir, "extension.yaml")) && existsSync(join(dir, "src", "app.js")))
}

/** Before @seomeow/sdk is on npm, link the SDK of this repository when we run from one. */
function findLocalSdk(): string | undefined {
  const sdk = join(here, "..", "..", "sdk")
  return existsSync(join(sdk, "dist", "index.js")) ? `file:${sdk}` : undefined
}

process.exitCode = main(process.argv.slice(2), {
  cwd: process.cwd(),
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  run: defaultRun,
  templateDir: findTemplateDir(),
  blockTemplateDir: findBlockTemplateDir(),
  sdkDependency: findLocalSdk(),
})
