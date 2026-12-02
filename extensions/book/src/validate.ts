/**
 * A structural check of an EPUB, run after every build (no Java needed), and EPUBCheck when it is
 * available. The structural check is not EPUBCheck: it covers what breaks a book in a reader most
 * often - the mimetype entry (first, stored, no extra field), container.xml pointing at the package,
 * every manifest item present in the archive and every archive file in the manifest, the spine
 * pointing at manifest items, one `nav` and one `cover-image`, well-formed XHTML (balanced tags), no
 * scripts and no remote images. EPUBCheck - "the de facto EPUB conformance checker used by the
 * publishing industry" (W3C EPUB 3.3) - runs when SEOMEOW_BOOK_EPUBCHECK points at epubcheck.jar.
 */
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"

import { readZip } from "./zip.js"

export interface CheckResult {
  ok: boolean
  errors: string[]
  files: number
  chapters: number
}

const VOID = new Set(["br", "img", "meta", "link", "hr", "input", "col", "area", "base", "source", "wbr"])

/** Balanced tags and no stray "<" or "&": enough to catch broken XHTML. */
export function wellFormed(xml: string): string | null {
  const body = xml.replace(/<\?xml[^>]*\?>/, "").replace(/<!DOCTYPE[^>]*>/i, "")
  const stack: string[] = []
  // Comments are skipped by the scanner itself (the first alternative), not cut out beforehand:
  // cutting them out could glue the text around a comment into a new tag. An unclosed `<!--`
  // is reported as a stray "<".
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) {
    if (m[0].startsWith("<!--")) continue
    if (!m[2]) return `stray "${m[0]}" at ${m.index}`
    const [, close, name, , self] = m
    if (close) {
      const top = stack.pop()
      if (top !== name) return `</${name}> closes <${top ?? "nothing"}>`
    } else if (!self) {
      if (VOID.has(name!.toLowerCase())) return `<${name}> must be self-closed in XHTML`
      stack.push(name!)
    }
  }
  return stack.length ? `<${stack.at(-1)}> is never closed` : null
}

export function checkEpub(buf: Buffer): CheckResult {
  const errors: string[] = []
  let entries: ReturnType<typeof readZip>
  try {
    entries = readZip(buf)
  } catch (e) {
    return { ok: false, errors: [`not a readable zip: ${(e as Error).message}`], files: 0, chapters: 0 }
  }
  const first = entries[0]
  if (!first || first.name !== "mimetype") errors.push("mimetype is not the first entry")
  else {
    if (first.method !== 0) errors.push("mimetype is compressed")
    if (first.extraLength !== 0) errors.push("mimetype has an extra field")
    if (first.data.toString("utf8") !== "application/epub+zip") errors.push("mimetype content is wrong")
  }
  const byName = new Map(entries.map((e) => [e.name, e]))
  const container = byName.get("META-INF/container.xml")?.data.toString("utf8")
  const opfPath = container ? /full-path="([^"]+)"/.exec(container)?.[1] : undefined
  if (!opfPath) errors.push("META-INF/container.xml is missing or names no package")
  const opf = opfPath ? byName.get(opfPath)?.data.toString("utf8") : undefined
  if (opfPath && !opf) errors.push(`package ${opfPath} is missing`)
  let chapters = 0
  if (opf) {
    const base = opfPath!.includes("/") ? opfPath!.slice(0, opfPath!.lastIndexOf("/") + 1) : ""
    for (const tag of ["dc:identifier", "dc:title", "dc:language"]) if (!new RegExp(`<${tag}[^>]*>[^<]+</${tag}>`).test(opf)) errors.push(`package has no ${tag}`)
    if (!/<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/.test(opf)) errors.push("package has no valid dcterms:modified")
    const items = [...opf.matchAll(/<item id="([^"]+)" href="([^"]+)" media-type="([^"]+)"(?: properties="([^"]+)")?\/>/g)].map((m) => ({ id: m[1]!, href: m[2]!.replace(/&amp;/g, "&"), type: m[3]!, props: m[4] ?? "" }))
    const ids = new Set(items.map((i) => i.id))
    if (items.filter((i) => i.props.split(" ").includes("nav")).length !== 1) errors.push("there must be exactly one nav item")
    if (items.filter((i) => i.props.split(" ").includes("cover-image")).length !== 1) errors.push("there must be exactly one cover-image item")
    const listed = new Set(items.map((i) => base + i.href))
    for (const i of items) {
      const e = byName.get(base + i.href)
      if (!e) {
        errors.push(`manifest item ${i.href} is not in the archive`)
        continue
      }
      if (i.type === "application/xhtml+xml") {
        const text = e.data.toString("utf8")
        const why = wellFormed(text)
        if (why) errors.push(`${i.href}: ${why}`)
        if (/<script\b/i.test(text)) errors.push(`${i.href}: has a script`)
        if (/<img[^>]+src="https?:/i.test(text)) errors.push(`${i.href}: remote image`)
        for (const m of text.matchAll(/(?:src|href)="([^"#:]+)(?:#[^"]*)?"/g)) {
          const target = base + m[1]!
          if (!listed.has(target)) errors.push(`${i.href}: links to ${m[1]} which is not in the manifest`)
        }
      }
    }
    for (const e of entries) if (e.name !== "mimetype" && !e.name.startsWith("META-INF/") && e.name !== opfPath && !listed.has(e.name)) errors.push(`${e.name} is in the archive but not in the manifest`)
    const spine = [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((m) => m[1]!)
    if (!spine.length) errors.push("the spine is empty")
    for (const id of spine) if (!ids.has(id)) errors.push(`spine refers to unknown item ${id}`)
    chapters = items.filter((i) => /^ch-\d+\.xhtml$/.test(i.href)).length
  }
  return { ok: errors.length === 0, errors, files: entries.length, chapters }
}

export interface EpubcheckResult {
  ran: boolean
  ok: boolean
  output: string
}

/** Runs EPUBCheck (`java -jar <jar> <file>`) when SEOMEOW_BOOK_EPUBCHECK names the jar. */
export function runEpubcheck(file: string, jar: string | undefined): EpubcheckResult {
  if (!jar) return { ran: false, ok: false, output: "SEOMEOW_BOOK_EPUBCHECK is not set: EPUBCheck was not run" }
  if (!existsSync(jar)) return { ran: false, ok: false, output: `EPUBCheck jar not found: ${jar}` }
  const r = spawnSync("java", ["-jar", jar, file], { encoding: "utf8", timeout: 180_000 })
  if (r.error) return { ran: false, ok: false, output: `java could not run: ${r.error.message}` }
  return { ran: true, ok: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() }
}
