import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, extname, join, relative } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

/**
 * No emoji in the open repository: the catalog, site, packages, templates and docs use the
 * line-icon system instead. Fails on Unicode Extended_Pictographic / Emoji_Presentation
 * characters, the variation selector that turns text into emoji, and check-mark glyphs.
 */

export const REPO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")

/** Roots checked by default (paths relative to the repository). */
export const ROOTS = [
  "site",
  "registry",
  "packages/sdk/src",
  "packages/mcp/src",
  "packages/embed/src",
  "packages/create-extension/src",
  "templates",
  "extensions",
  "docs",
  "README.md",
  "README.en.md",
  "AGENTS.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "RELEASE.md",
  ".github",
  ".dockerignore",
  "scripts/release",
]

// out and .data: local output of extensions (extensions/*/.gitignore), may hold real users' text.
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "coverage", "out", ".data"])
const BINARY = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".pdf", ".epub", ".gz"])
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u{FE0F}\u{20E3}\u{2713}\u{2714}\u{2705}\u{2611}]/gu

export interface EmojiHit {
  file: string
  line: number
  char: string
  code: string
}

export function findEmoji(text: string): { char: string; code: string; line: number }[] {
  const hits: { char: string; code: string; line: number }[] = []
  text.split("\n").forEach((content, i) => {
    for (const match of content.matchAll(EMOJI)) {
      const char = match[0]
      hits.push({ char, code: `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`, line: i + 1 })
    }
  })
  return hits
}

function walk(path: string, out: string[]): void {
  let stat
  try {
    stat = statSync(path)
  } catch {
    return
  }
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) if (!SKIP_DIRS.has(entry)) walk(join(path, entry), out)
  } else if (!BINARY.has(extname(path).toLowerCase())) {
    out.push(path)
  }
}

export function scan(roots: string[] = ROOTS, base = REPO_DIR): EmojiHit[] {
  const files: string[] = []
  for (const root of roots) walk(join(base, root), files)
  return files.flatMap((file) =>
    findEmoji(readFileSync(file, "utf8")).map((hit) => ({ file: relative(base, file), ...hit })),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hits = scan()
  if (hits.length > 0) {
    console.error("Emoji are not allowed here; use the line icons in site/assets/icons or plain text:")
    for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.code}`)
    process.exit(1)
  }
  console.log("No emoji found.")
}
