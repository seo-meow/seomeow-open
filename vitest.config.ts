import { defineConfig } from "vitest/config"

// Workspace packages resolve to their TypeScript sources through the "source" export condition,
// so tests never depend on a previous build.
const conditions = ["source", "import", "module", "node", "default"]

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    include: ["packages/*/test/**/*.test.ts", "registry/test/**/*.test.ts", "site/test/**/*.test.ts", "scripts/test/**/*.test.ts", "templates/extension/test/**/*.test.ts", "extensions/*/test/**/*.test.ts", "workers/*/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
  },
})
