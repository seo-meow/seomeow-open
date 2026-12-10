/**
 * The cover, made from the channel itself: its title, the author line, the channel avatar
 * (`/cdn/c.jpg`, embedded) and a colour picked from the channel name. A typographic SVG (no image
 * model, no rights question); when a headless Chromium is available the builder also renders it to a
 * PNG, which readers show best in their library view.
 */
import { createHash } from "node:crypto"

import type { BookImage } from "./assets.js"
import { escapeXml } from "./xhtml.js"

export const COVER_W = 1600
// A5 proportions (1 : 1.414), so the same picture fills the PDF cover page without cropping.
export const COVER_H = 2263

const PALETTE = [
  ["#1f3a4d", "#f4efe6"],
  ["#3b2f4a", "#f3eee8"],
  ["#20403a", "#f1efe7"],
  ["#4a2e2a", "#f6efe6"],
  ["#2b2f36", "#f2f0ea"],
  ["#2e3f2a", "#f3f0e4"],
] as const

/** Splits a title into lines of at most `max` characters, on spaces where possible. */
export function wrap(text: string, max: number, maxLines = 5): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ")
  const lines: string[] = []
  let line = ""
  for (const w of words) {
    const chunks = w.length > max ? w.match(new RegExp(`.{1,${max}}`, "gu"))! : [w]
    for (const c of chunks) {
      if (!line) line = c
      else if ((line + " " + c).length <= max) line += " " + c
      else {
        lines.push(line)
        line = c
      }
    }
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines)
    cut[maxLines - 1] = `${cut[maxLines - 1]!.replace(/[\s.,;:!?-]+$/, "")}...`
    return cut
  }
  return lines
}

export interface CoverInput {
  title: string
  author: string
  subtitle?: string
  footer?: string
  avatar?: BookImage | null
}

export function coverSvg(c: CoverInput): string {
  const [bg, fg] = PALETTE[createHash("sha256").update(c.title + c.author).digest()[0]! % PALETTE.length]!
  const titleLines = wrap(c.title, 16, 5)
  const size = titleLines.length > 3 ? 120 : 140
  const top = c.avatar ? 1080 : 760
  const title = titleLines
    .map((l, i) => `<text x="800" y="${top + i * size * 1.2}" font-size="${size}" font-weight="700" text-anchor="middle">${escapeXml(l)}</text>`)
    .join("\n    ")
  const after = top + (titleLines.length - 1) * size * 1.2
  const subtitle = c.subtitle ? `<text x="800" y="${after + 150}" font-size="64" text-anchor="middle" opacity="0.8">${escapeXml(c.subtitle)}</text>` : ""
  const avatar = c.avatar
    ? `<clipPath id="a"><circle cx="800" cy="640" r="240"/></clipPath>
  <image x="560" y="400" width="480" height="480" preserveAspectRatio="xMidYMid slice" clip-path="url(#a)" xlink:href="data:${c.avatar.mediaType};base64,${c.avatar.data.toString("base64")}"/>
  <circle cx="800" cy="640" r="242" fill="none" stroke="${fg}" stroke-width="6" opacity="0.6"/>`
    : ""
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="${COVER_W}" height="${COVER_H}" viewBox="0 0 ${COVER_W} ${COVER_H}">
  <title>${escapeXml(c.title)}</title>
  <rect width="${COVER_W}" height="${COVER_H}" fill="${bg}"/>
  <rect x="80" y="80" width="${COVER_W - 160}" height="${COVER_H - 160}" fill="none" stroke="${fg}" stroke-width="4" opacity="0.5"/>
  ${avatar}
  <g fill="${fg}" font-family="Georgia, 'Times New Roman', serif">
    ${title}
    ${subtitle}
    <text x="800" y="${COVER_H - 300}" font-size="76" text-anchor="middle">${escapeXml(c.author)}</text>
    ${c.footer ? `<text x="800" y="${COVER_H - 180}" font-size="48" text-anchor="middle" opacity="0.7">${escapeXml(c.footer)}</text>` : ""}
  </g>
</svg>
`
}
