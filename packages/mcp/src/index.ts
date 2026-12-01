#!/usr/bin/env node
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { parseAllowedHosts } from "./guard.js"
import { createSeoMeowMcpServer } from "./server.js"

/** dist/template in the published package; templates/extension when run from the repo. */
function findTemplateDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [join(here, "template"), join(here, "..", "..", "..", "templates", "extension")]
  return candidates.find((dir) => existsSync(join(dir, "extension.yaml"))) ?? candidates[0]!
}

/** Before @seomeow/sdk is on npm, scaffolded projects link the SDK of this repo, if we run from one. */
function findLocalSdk(): string | undefined {
  const sdk = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "sdk")
  return existsSync(join(sdk, "dist", "index.js")) ? `file:${sdk}` : undefined
}

const server = createSeoMeowMcpServer({
  templateDir: findTemplateDir(),
  sdkDependency: findLocalSdk(),
  allowedHosts: parseAllowedHosts(process.env.SEOMEOW_MCP_ALLOWED_HOSTS),
  // Beta: the avatar extension's tools are off unless the person who runs the server turns them on.
  avatar: process.env.SEOMEOW_MCP_AVATAR === "1",
})
await server.connect(new StdioServerTransport())
// stdout belongs to the protocol; log to stderr only.
console.error("seomeow-mcp: ready on stdio")
