#!/usr/bin/env node
// Release version: the git tag (v1.2.3) is the source of truth for the npm packages.
//
//   node scripts/release/version.mjs current          prints the committed version (fails if the places disagree)
//   node scripts/release/version.mjs from-ref <ref>   prints version=, prerelease=, tagged= for $GITHUB_OUTPUT
//   node scripts/release/version.mjs set <version>    writes <version> into every place below (CI, before the build)
//
// "set" changes the working tree only; the commit keeps the version it had. Every pattern must
// match exactly once, so a refactor that moves a version fails the release instead of skipping it.

import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

export const REPO_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

/** Published packages, in publish order (no runtime dependencies between them: workspace code is bundled). */
export const PACKAGES = ["packages/sdk", "packages/embed", "packages/mcp", "packages/create-extension"]

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/

/** Every place that carries the release version: file, pattern with one capture group for the version. */
export const PLACES = [
  ...PACKAGES.map((dir) => ({ file: `${dir}/package.json`, pattern: /^ {2}"version": "([^"]+)",$/m })),
  { file: "packages/sdk/src/index.ts", pattern: /^export const VERSION = "([^"]+)"$/m },
  { file: "packages/embed/src/index.ts", pattern: /^export const VERSION = "([^"]+)"$/m },
  { file: "packages/mcp/src/server.ts", pattern: /^export const SERVER_VERSION = "([^"]+)"$/m },
  { file: "packages/mcp/src/snippet.ts", pattern: /^export const EMBED_VERSION = "([^"]+)"$/m },
  // The template (copied into @seomeow/mcp and create-seomeow-extension) depends on the SDK of the same release.
  { file: "templates/extension/package.json", pattern: /"@seomeow\/sdk": "\^([^"]+)"/m },
]

export function isVersion(value) {
  return SEMVER.test(value)
}

function matchOnce(text, pattern, file) {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`)
  const matches = [...text.matchAll(global)]
  if (matches.length !== 1) throw new Error(`${file}: expected one version match for ${pattern}, found ${matches.length}`)
  return matches[0]
}

/** Versions found in every place: [{ file, version }]. */
export function readVersions(root = REPO_DIR) {
  return PLACES.map(({ file, pattern }) => ({ file, version: matchOnce(readFileSync(join(root, file), "utf8"), pattern, file)[1] }))
}

/** The one committed version; throws when the places disagree. */
export function currentVersion(root = REPO_DIR) {
  const found = readVersions(root)
  const versions = [...new Set(found.map((f) => f.version))]
  if (versions.length !== 1) {
    throw new Error(`Versions disagree:\n${found.map((f) => `  ${f.file}: ${f.version}`).join("\n")}`)
  }
  return versions[0]
}

/** Writes `version` into every place. Returns the list of files changed. */
export function setVersion(version, root = REPO_DIR) {
  if (!isVersion(version)) throw new Error(`Not a semver version: ${version}`)
  const changed = []
  const contents = new Map()
  for (const { file, pattern } of PLACES) {
    const text = contents.get(file) ?? readFileSync(join(root, file), "utf8")
    const match = matchOnce(text, pattern, file)
    const full = match[0]
    const next = text.slice(0, match.index) + full.replace(match[1], version) + text.slice(match.index + full.length)
    contents.set(file, next)
  }
  for (const [file, text] of contents) {
    writeFileSync(join(root, file), text)
    changed.push(file)
  }
  return changed
}

/**
 * Version for a git ref. refs/tags/v1.2.3 -> 1.2.3 (tagged); any other ref -> the committed version
 * (not tagged: a pull request dry run). A tag that is not v<semver> throws.
 */
export function versionFromRef(ref, root = REPO_DIR) {
  const tag = /^refs\/tags\/(.+)$/.exec(ref ?? "")?.[1]
  if (!tag) {
    const version = currentVersion(root)
    return { version, prerelease: version.includes("-"), tagged: false }
  }
  const version = tag.replace(/^v/, "")
  if (!tag.startsWith("v") || !isVersion(version)) throw new Error(`Tag ${tag} is not v<major>.<minor>.<patch>[-pre]`)
  return { version, prerelease: version.includes("-"), tagged: true }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, arg] = process.argv.slice(2)
  try {
    if (command === "current") {
      console.log(currentVersion())
    } else if (command === "from-ref") {
      const { version, prerelease, tagged } = versionFromRef(arg)
      console.log(`version=${version}\nprerelease=${prerelease}\ntagged=${tagged}`)
    } else if (command === "set") {
      for (const file of setVersion(arg)) console.log(`${file}: ${arg}`)
    } else {
      console.error("Usage: version.mjs current | from-ref <git ref> | set <version>")
      process.exit(2)
    }
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
