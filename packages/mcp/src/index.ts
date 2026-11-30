#!/usr/bin/env node
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { createSeoMeowMcpServer } from "./server.js"

/** dist/template in the published package; templates/extension when run from the repo. */
function findTemplateDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [join(here, "template"), join(here, "..", "..", "..", "templates", "extension")]
  return candidates.find((dir) => existsSync(join(dir, "extension.yaml"))) ?? candidates[0]!
}

const server = createSeoMeowMcpServer({ templateDir: findTemplateDir() })
await server.connect(new StdioServerTransport())
// stdout belongs to the protocol; log to stderr only.
console.error("seomeow-mcp: ready on stdio")
