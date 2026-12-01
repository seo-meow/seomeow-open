#!/usr/bin/env node
/**
 * seomeow dev: a real public SeoMeow blog on localhost with your blocks in the slots.
 *
 *   seomeow dev                         live demo channel
 *   seomeow dev --channel <username>    any public SeoMeow blog (also ?channel= in the page)
 *   seomeow dev --post <slug>           open this post
 *   seomeow dev --fixtures              offline: a made-up demo channel, no network
 *   seomeow dev --port 4300             preview port; the block service takes the next one
 *
 * Inside this starter: npm run dev (same thing). Blocks come from ./src/blocks of the current
 * folder when it has one, otherwise from this package.
 */
import { existsSync, realpathSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { supervise } from "../dev/server.js"

const PKG = join(dirname(fileURLToPath(import.meta.url)), "..")

export const USAGE = `Usage: seomeow dev [--channel <username>] [--post <slug>] [--fixtures] [--port <n>]

  --channel <name>   public SeoMeow channel (Telegram username or <name>.seomeow.com)
  --post <slug>      post to open (default: the latest)
  --fixtures         offline mode: made-up demo channel from fixtures/demo.js, no network
  --port <n>         preview port (default 4300); the block service uses <n>+1
  -h, --help         this help`

export function parse(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      channel: { type: "string" },
      post: { type: "string" },
      fixtures: { type: "boolean", default: false },
      port: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  })
  const command = positionals[0] ?? "dev"
  const port = values.port === undefined ? 4300 : Number(values.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65534) throw new Error("--port must be a number from 1024 to 65534")
  return { command, help: values.help, channel: values.channel, post: values.post, fixtures: values.fixtures, port }
}

function projectDir(cwd) {
  return existsSync(join(cwd, "src", "blocks", "index.js")) && existsSync(join(cwd, "src", "app.js")) ? cwd : PKG
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  let args
  try {
    args = parse(process.argv.slice(2))
  } catch (error) {
    console.error(String(error.message))
    console.error(USAGE)
    process.exit(2)
  }
  if (args.help || args.command !== "dev") {
    console.log(USAGE)
    process.exit(args.help ? 0 : 2)
  }
  supervise({
    projectDir: projectDir(process.cwd()),
    env: {
      SEOMEOW_DEV_PORT: String(args.port),
      SEOMEOW_DEV_CHANNEL: args.channel ?? process.env.SEOMEOW_DEV_CHANNEL ?? "",
      SEOMEOW_DEV_POST: args.post ?? "",
      SEOMEOW_DEV_FIXTURES: args.fixtures || process.env.SEOMEOW_DEV_FIXTURES === "1" ? "1" : "",
    },
  })
}
