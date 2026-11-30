import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { findEmoji, scan } from "../check-emoji.js"

describe("check-emoji", () => {
  it("flags emoji, emoji-style symbols and check marks", () => {
    const sample = ["rocket \u{1F680}", "thumbs \u{1F44D}", "bolt ⚡", "check ✓", "heavy ✔", "arrow ↗", "heart ❤️"].join("\n")
    const codes = findEmoji(sample).map((h) => h.code)
    expect(codes).toEqual(expect.arrayContaining(["U+1F680", "U+1F44D", "U+26A1", "U+2713", "U+2714", "U+2197", "U+2764", "U+FE0F"]))
    expect(findEmoji("line\n\u{1F680}")[0]!.line).toBe(2)
  })

  it("lets plain typography through", () => {
    expect(findEmoji("Текст — «кавычки», стрелка → и ←, точка · многоточие … № 5, (c) 2026")).toEqual([])
  })

  it("scans text files, skips binaries and node_modules", () => {
    const dir = mkdtempSync(join(tmpdir(), "seomeow-emoji-"))
    mkdirSync(join(dir, "docs", "node_modules"), { recursive: true })
    writeFileSync(join(dir, "docs", "ok.md"), "clean")
    writeFileSync(join(dir, "docs", "bad.md"), "ok\nship it \u{1F680}")
    writeFileSync(join(dir, "docs", "node_modules", "x.md"), "\u{1F680}")
    writeFileSync(join(dir, "docs", "img.png"), "\u{1F680}")
    expect(scan(["docs"], dir)).toEqual([{ file: join("docs", "bad.md"), line: 2, char: "\u{1F680}", code: "U+1F680" }])
  })

  it("the repository itself has no emoji", () => {
    expect(scan()).toEqual([])
  })
})
