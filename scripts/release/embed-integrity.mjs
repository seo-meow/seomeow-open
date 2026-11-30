#!/usr/bin/env node
// Subresource Integrity for the CDN copy of @seomeow/embed. Run after `version.mjs set` and
// `npm run build`, in the job that publishes: the hash is of the very file that goes to npm, and
// jsDelivr serves that file unchanged. Prints Markdown for the job summary: the pinned URL, its
// `integrity` value and the script tag to paste (the blogs cabinet: EMBED_SCRIPT_INTEGRITY in
// lib/extensions/channel.ts; docs/embed.md). RELEASE.md, step 4, says how to check it after publishing.

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { REPO_DIR } from "./version.mjs"

export const EMBED_FILE = "packages/embed/dist/seomeow-embed.js"

/** `sha384-<base64>` of the bytes, the value of a script tag's `integrity` attribute. */
export function integrityOf(bytes) {
  return `sha384-${createHash("sha384").update(bytes).digest("base64")}`
}

export function cdnUrl(version) {
  return `https://cdn.jsdelivr.net/npm/@seomeow/embed@${version}/dist/seomeow-embed.js`
}

export function summary(version, integrity) {
  const url = cdnUrl(version)
  return [
    `### @seomeow/embed ${version}: integrity`,
    "",
    `- URL: \`${url}\``,
    `- integrity: \`${integrity}\``,
    "",
    "```html",
    `<script src="${url}" integrity="${integrity}" crossorigin="anonymous" data-channel="..." async></script>`,
    "```",
    "",
  ].join("\n")
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const version = JSON.parse(readFileSync(join(REPO_DIR, "packages/embed/package.json"), "utf8")).version
  const bytes = readFileSync(join(REPO_DIR, EMBED_FILE))
  process.stdout.write(summary(version, integrityOf(bytes)))
}
