/**
 * EPUB 3 from the book model: `mimetype` first and stored, META-INF/container.xml, a package
 * document with dc:identifier, dc:title, dc:creator, dc:language and dcterms:modified, the cover
 * (PNG when rendered, otherwise SVG) as `cover-image`, a cover page, a title page, the `nav`
 * table of contents (chapters and posts), one XHTML per chapter, images inside the file, a colophon
 * and one stylesheet. No scripts, no remote resources.
 */
import { type Book, BRIDGE_LABEL, colophon } from "./book.js"
import { escapeXml } from "./xhtml.js"
import { writeZip, type ZipInput } from "./zip.js"

export const BOOK_CSS = `body { font-family: Georgia, "Times New Roman", serif; line-height: 1.5; margin: 0 5%; }
h1 { font-size: 1.6em; margin: 2em 0 1em; text-align: center; page-break-before: always; break-before: page; }
h2 { font-size: 1.2em; margin: 2em 0 0.2em; }
p { margin: 0 0 0.7em; text-indent: 0; }
.date { font-size: 0.8em; color: #666; margin: 0 0 1em; }
.source { font-size: 0.8em; color: #666; margin: 0.5em 0 1.5em; }
figure { margin: 1em 0; text-align: center; page-break-inside: avoid; break-inside: avoid; }
figure img { max-width: 100%; max-height: 90vh; }
figcaption { font-size: 0.85em; color: #555; }
blockquote { margin: 1em 1.5em; font-style: italic; }
pre, code { font-family: "Courier New", monospace; font-size: 0.9em; }
pre { white-space: pre-wrap; }
.u { text-decoration: underline; }
.title-page { text-align: center; margin-top: 30%; }
.title-page .t { font-size: 2em; font-weight: bold; margin-bottom: 0.5em; }
.cover { margin: 0; padding: 0; text-align: center; }
.cover img { max-width: 100%; height: 100%; }
nav ol { list-style: none; padding-left: 1em; }
.bridge { margin: 0 1.5em 2em; text-align: center; font-style: italic; }
.bridge .label { font-style: normal; font-size: 0.75em; letter-spacing: 0.1em; text-transform: uppercase; color: #777; }
`

function doc(lang: string, title: string, body: string, opts: { epubNs?: boolean; bodyClass?: string } = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml"${opts.epubNs ? ' xmlns:epub="http://www.idpf.org/2007/ops"' : ""} lang="${lang}" xml:lang="${lang}">
<head>
<meta charset="UTF-8"/>
<title>${escapeXml(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body${opts.bodyClass ? ` class="${opts.bodyClass}"` : ""}>
${body}
</body>
</html>
`
}

export function chapterXhtml(b: Book, ci: number): string {
  const c = b.chapters[ci]!
  const posts = c.posts
    .map(
      (p) => `<section id="${p.anchor}">
<h2>${escapeXml(p.title)}</h2>
<p class="date">${escapeXml(p.dateLabel)}</p>
${p.html}
<p class="source"><a href="${escapeXml(p.url)}">${b.language === "ru" ? "Пост в блоге" : "The post on the blog"}</a></p>
</section>`,
    )
    .join("\n")
  return doc(b.language, c.title, `<section id="${c.anchor}">\n<h1>${escapeXml(c.title)}</h1>\n${c.bridge ? `<aside class="bridge" epub:type="preamble"><p class="label">${BRIDGE_LABEL[b.language] ?? BRIDGE_LABEL.en}</p><p>${escapeXml(c.bridge)}</p></aside>\n` : ""}${posts}\n</section>`, { epubNs: true })
}

export function navXhtml(b: Book): string {
  const ru = b.language === "ru"
  const items = b.chapters
    .map(
      (c) =>
        `<li><a href="${c.file}">${escapeXml(c.title)}</a>\n<ol>\n${c.posts.map((p) => `<li><a href="${c.file}#${p.anchor}">${escapeXml(p.title)}</a></li>`).join("\n")}\n</ol></li>`,
    )
    .join("\n")
  const body = `<nav epub:type="toc" id="toc">
<h1>${ru ? "Содержание" : "Contents"}</h1>
<ol>
${items}
<li><a href="colophon.xhtml">${ru ? "О книге" : "About this book"}</a></li>
</ol>
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden">
<ol>
<li><a epub:type="cover" href="cover.xhtml">${ru ? "Обложка" : "Cover"}</a></li>
<li><a epub:type="bodymatter" href="${b.chapters[0]?.file ?? "title.xhtml"}">${ru ? "Начало" : "Start"}</a></li>
</ol>
</nav>`
  return doc(b.language, ru ? "Содержание" : "Contents", body, { epubNs: true })
}

export interface EpubFile {
  name: string
  data: string | Buffer
  mediaType: string
  id?: string
  properties?: string
}

export function epubFiles(b: Book): { files: EpubFile[]; spine: string[] } {
  const coverHref = b.coverRaster ? `images/cover.${b.coverRaster.ext}` : "images/cover.svg"
  const files: EpubFile[] = [
    { name: "style.css", data: BOOK_CSS, mediaType: "text/css", id: "css" },
    b.coverRaster
      ? { name: coverHref, data: b.coverRaster.data, mediaType: b.coverRaster.mediaType, id: "cover-image", properties: "cover-image" }
      : { name: coverHref, data: b.coverSvg, mediaType: "image/svg+xml", id: "cover-image", properties: "cover-image" },
    { name: "cover.xhtml", data: doc(b.language, b.title, `<div class="cover"><img src="${coverHref}" alt="${escapeXml(b.title)}"/></div>`, { bodyClass: "cover" }), mediaType: "application/xhtml+xml", id: "cover" },
    {
      name: "title.xhtml",
      data: doc(b.language, b.title, `<div class="title-page">\n<p class="t">${escapeXml(b.title)}</p>\n<p>${escapeXml(b.byline)}</p>\n<p>${escapeXml(b.periodLabel)}</p>\n</div>`),
      mediaType: "application/xhtml+xml",
      id: "title",
    },
    { name: "nav.xhtml", data: navXhtml(b), mediaType: "application/xhtml+xml", id: "nav", properties: "nav" },
    ...b.chapters.map((c, i) => ({ name: c.file, data: chapterXhtml(b, i), mediaType: "application/xhtml+xml", id: `ch${i + 1}` })),
    { name: "colophon.xhtml", data: doc(b.language, b.language === "ru" ? "О книге" : "About this book", colophon(b)), mediaType: "application/xhtml+xml", id: "colophon" },
    ...b.images.map((img, i) => ({ name: img.href, data: img.data, mediaType: img.mediaType, id: `img${i + 1}` })),
  ]
  const chapters = b.chapters.map((_, i) => `ch${i + 1}`)
  // A story opens on its hook: the contents page comes after the chapters (the reader's menu still has it).
  const spine = b.story ? ["cover", "title", ...chapters, "nav", "colophon"] : ["cover", "title", "nav", ...chapters, "colophon"]
  return { files, spine }
}

export function opf(b: Book, files: EpubFile[], spine: string[]): string {
  const manifest = files.map((f) => `    <item id="${f.id}" href="${escapeXml(f.name)}" media-type="${f.mediaType}"${f.properties ? ` properties="${f.properties}"` : ""}/>`).join("\n")
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${b.language}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${escapeXml(b.identifier)}</dc:identifier>
    <dc:title>${escapeXml(b.title)}</dc:title>
    <dc:creator>${escapeXml(b.author)}</dc:creator>
    <dc:language>${b.language}</dc:language>
    <dc:source>${escapeXml(b.channel.baseLink)}</dc:source>
    <dc:publisher>${escapeXml(b.channel.tgLink)}</dc:publisher>
    <meta property="dcterms:modified">${b.modified}</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine>
${spine.map((id) => `    <itemref idref="${id}"${id === "nav" ? ' linear="yes"' : ""}/>`).join("\n")}
  </spine>
</package>
`
}

export const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`

export function buildEpub(b: Book): Buffer {
  const { files, spine } = epubFiles(b)
  const entries: ZipInput[] = [
    { name: "mimetype", data: "application/epub+zip", compress: false },
    { name: "META-INF/container.xml", data: CONTAINER_XML },
    { name: "OEBPS/content.opf", data: opf(b, files, spine) },
    ...files.map((f) => ({ name: `OEBPS/${f.name}`, data: f.data, compress: !/^image\/(jpeg|png|gif|webp)$/.test(f.mediaType) })),
  ]
  return writeZip(entries, new Date(b.modified))
}
