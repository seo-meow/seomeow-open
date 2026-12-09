/**
 * Print HTML from the book model, and PDF from it through a headless Chromium when one is found.
 *
 *   pdf        A5 (148 x 210 mm), page numbers at the bottom, contents with links, link addresses in
 *              brackets after the text, images from the local images/ folder
 *   print_pdf  the same pages on 154 x 216 mm: A5 with 3 mm bleed on each side, margins moved in by
 *              3 mm. Chromium draws no crop marks; a print shop that needs them gets them from
 *              a CSS Paged Media engine (WeasyPrint, Paged.js), the next step in the doc
 *
 * The browser runs with its own empty profile and with every host name resolving to nothing, so a
 * page that tried to load a remote address (there is none: images are local files, the stylesheet
 * is inline) could not reach the network.
 */
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { pathToFileURL } from "node:url"

import { type Book, BRIDGE_LABEL, colophon } from "./book.js"
import { escapeXml } from "./xhtml.js"

export type PrintVariant = "pdf" | "print_pdf"

function css(variant: PrintVariant): string {
  const bleed = variant === "print_pdf"
  return `@page { size: ${bleed ? "154mm 216mm" : "A5"}; margin: ${bleed ? "21mm 19mm 23mm 19mm" : "18mm 16mm 20mm 16mm"};
  @bottom-center { content: counter(page); font: 9pt Georgia, serif; color: #555; } }
@page :first { @bottom-center { content: none; } }
@page cover { margin: 0; @bottom-center { content: none; } }
html { font: 10.5pt/1.45 Georgia, "Times New Roman", serif; color: #111; }
body { margin: 0; }
.cover { page: cover; height: ${bleed ? "216mm" : "210mm"}; width: ${bleed ? "154mm" : "148mm"}; break-after: page; }
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.title-page { text-align: center; padding-top: 40mm; break-after: page; }
.title-page .t { font-size: 22pt; font-weight: bold; margin-bottom: 6mm; }
.toc { break-after: page; }
.toc ol { list-style: none; padding-left: 0; }
.toc ol ol { padding-left: 5mm; font-size: 9.5pt; }
.toc a { color: inherit; text-decoration: none; }
h1 { font-size: 16pt; text-align: center; margin: 25mm 0 10mm; break-before: page; }
h2 { font-size: 12pt; margin: 8mm 0 1mm; break-after: avoid; }
p { margin: 0 0 2.2mm; orphans: 2; widows: 2; }
.date { font-size: 8.5pt; color: #666; margin-bottom: 3mm; }
.source { font-size: 8pt; color: #666; margin: 2mm 0 5mm; }
.url { font-size: 8pt; color: #666; word-break: break-all; }
a { color: inherit; }
figure { margin: 4mm 0; text-align: center; break-inside: avoid; }
figure img { max-width: 100%; max-height: 120mm; }
figcaption { font-size: 8.5pt; color: #555; }
blockquote { margin: 3mm 6mm; font-style: italic; }
pre, code { font-family: "Courier New", monospace; font-size: 9pt; }
pre { white-space: pre-wrap; }
.u { text-decoration: underline; }
.colophon { break-before: page; font-size: 9pt; color: #333; }
.bridge { margin: -4mm 8mm 9mm; text-align: center; font-style: italic; font-size: 10pt; color: #333; }
.bridge .label { font-style: normal; font-size: 7.5pt; letter-spacing: 0.12em; text-transform: uppercase; color: #777; margin-bottom: 1.5mm; }
.toc.end { break-before: page; }
`
}

export function printHtml(b: Book, variant: PrintVariant, coverHref: string): string {
  const ru = b.language === "ru"
  const toc = b.chapters
    .map((c) => `<li><a href="#${c.anchor}">${escapeXml(c.title)}</a><ol>${c.posts.map((p) => `<li><a href="#${p.anchor}">${escapeXml(p.title)}</a></li>`).join("")}</ol></li>`)
    .join("\n")
  // A story opens on its hook: the contents go to the end of the book.
  const tocHtml = `<nav class="toc${b.story ? " end" : ""}"><h1 style="break-before: auto; margin-top: 0">${ru ? "Содержание" : "Contents"}</h1><ol>
${toc}
</ol></nav>`
  const chapters = b.chapters
    .map(
      (c) => `<section id="${c.anchor}">
<h1>${escapeXml(c.title)}</h1>
${c.bridge ? `<aside class="bridge"><p class="label">${BRIDGE_LABEL[b.language] ?? BRIDGE_LABEL.en}</p><p>${escapeXml(c.bridge)}</p></aside>\n` : ""}${c.posts
  .map(
    (p) => `<article id="${p.anchor}">
<h2>${escapeXml(p.title)}</h2>
<p class="date">${escapeXml(p.dateLabel)}</p>
${p.printHtml}
<p class="source">${ru ? "Пост в блоге" : "The post on the blog"}: <span class="url">${escapeXml(p.url)}</span></p>
</article>`,
  )
  .join("\n")}
</section>`,
    )
    .join("\n")
  return `<!DOCTYPE html>
<html lang="${b.language}">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: data:; style-src 'unsafe-inline'"/>
<title>${escapeXml(b.title)}</title>
<style>
${css(variant)}</style>
</head>
<body>
<div class="cover"><img src="${escapeXml(coverHref)}" alt="${escapeXml(b.title)}"/></div>
<div class="title-page"><p class="t">${escapeXml(b.title)}</p><p>${escapeXml(b.byline)}</p><p>${escapeXml(b.periodLabel)}</p></div>
${b.story ? "" : tocHtml}
${chapters}
${b.story ? tocHtml : ""}
<section class="colophon">
${colophon(b)}
</section>
</body>
</html>
`
}

/** A headless Chromium: SEOMEOW_BOOK_CHROME, a browser on PATH, Google Chrome, or Playwright's shell. */
export function findChrome(env: Record<string, string | undefined>): string | null {
  if (env.SEOMEOW_BOOK_CHROME !== undefined) return env.SEOMEOW_BOOK_CHROME && existsSync(env.SEOMEOW_BOOK_CHROME) ? env.SEOMEOW_BOOK_CHROME : null
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome-headless-shell"]) {
      const p = join(dir, name)
      if (dir && existsSync(p)) return p
    }
  }
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if (existsSync(mac)) return mac
  const pw = join(env.HOME ?? "", "Library", "Caches", "ms-playwright")
  if (existsSync(pw)) {
    for (const d of readdirSync(pw).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse()) {
      for (const sub of readdirSync(join(pw, d))) {
        const p = join(pw, d, sub, "chrome-headless-shell")
        if (existsSync(p)) return p
      }
    }
  }
  return null
}

function chromeArgs(profile: string): string[] {
  return [
    "--headless",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    `--user-data-dir=${profile}`,
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--allow-file-access-from-files",
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  ]
}

function run(chrome: string, args: string[], out: string): void {
  const profile = mkdtempSync(join(tmpdir(), "book-chrome-"))
  try {
    const r = spawnSync(chrome, [...chromeArgs(profile), ...args], { encoding: "utf8", timeout: 240_000 })
    if (r.error) throw new Error(`the browser did not start: ${r.error.message}`)
    if (!existsSync(out)) throw new Error(`the browser wrote no file (exit ${r.status}): ${(r.stderr ?? "").split("\n").slice(-3).join(" ")}`)
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
}

export function htmlToPdf(chrome: string, htmlFile: string, pdfFile: string): void {
  rmSync(pdfFile, { force: true })
  run(chrome, ["--no-pdf-header-footer", "--virtual-time-budget=15000", `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href], pdfFile)
}

export function svgToPng(chrome: string, htmlFile: string, pngFile: string, w: number, h: number): void {
  rmSync(pngFile, { force: true })
  run(chrome, ["--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${w},${h}`, `--screenshot=${pngFile}`, pathToFileURL(htmlFile).href], pngFile)
}

/** Pages in a PDF, by counting page objects (no PDF library). */
export function pdfPages(buf: Buffer): number {
  return (buf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length
}
