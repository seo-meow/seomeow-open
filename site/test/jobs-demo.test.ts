/**
 * The jobs demos the marketplace ships (site/dist/demo/jobs/): built from the saved copies of real
 * channels, so no phone or e-mail of a recruiter may reach them; every page has noindex and its
 * canonical on this site's /demo/jobs/<channel>/, not on a <channel>.seomeow.com that does not exist.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { leaks } from "../../extensions/jobs/src/redact.js"
import { buildDemos } from "../scripts/demos.js"

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]))

describe("jobs demos in the build", () => {
  it("0 phones and e-mails, noindex, canonical on the site's own demo address", async () => {
    const out = mkdtempSync(join(tmpdir(), "seomeow-jobs-demo-"))
    try {
      await buildDemos(out, { quiet: true, siteUrl: "https://catalog.example.org" })
      const dir = join(out, "demo", "jobs")
      const all = files(dir).filter((f) => /\.(html|json|txt|xml)$/.test(f))
      expect(all.length).toBeGreaterThan(100)
      expect(leaks(all.map((f) => readFileSync(f, "utf8")).join("\n"))).toEqual({ mobileRu: 0, phone: 0, personalEmail: 0, email: 0 })
      for (const f of all.filter((x) => x.endsWith(".html") && !x.endsWith(join("jobs", "index.html")))) {
        const page = readFileSync(f, "utf8")
        expect(page).toContain('<meta name="robots" content="noindex">')
        expect(page).toMatch(/<link rel="canonical" href="https:\/\/catalog\.example\.org\/demo\/jobs\/(execselect|talients|zulialoikova)\//)
        expect(page).not.toContain('"@type":"JobPosting"')
      }
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }, 120_000)
})
