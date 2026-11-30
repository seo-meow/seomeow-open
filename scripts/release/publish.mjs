#!/usr/bin/env node
// Publishes the four npm packages of a release. Run after `version.mjs set` and `npm run build`.
//
// Environment:
//   NODE_AUTH_TOKEN   npm token (secrets.NPM_TOKEN). Missing = dry run with a loud warning, never a silent no-op.
//   RELEASE_DRY_RUN   "true" forces a dry run (pull requests).
//   REPO_PRIVATE      "true" when the GitHub repository is private: npm provenance needs a public
//                     repository, so a real publish stops with an explanation instead of a cryptic E422.
//
// A version that is already on npm is skipped, so re-running a release after a partial failure is safe.
// Pre-release versions (1.2.3-rc.1) go to the dist-tag "next", not "latest".

import { spawnSync } from "node:child_process"
import { appendFileSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { PACKAGES, REPO_DIR } from "./version.mjs"

function npm(args) {
  const result = spawnSync("npm", args, { cwd: REPO_DIR, encoding: "utf8" })
  if (result.error) throw result.error
  return result
}

/** true / false, or throws when npm cannot tell (network, auth). */
export function isPublished(name, version, run = npm) {
  const result = run(["view", `${name}@${version}`, "version", "--json"])
  if (result.status === 0) return result.stdout.trim() !== ""
  if (/E404|404 Not Found/.test(`${result.stderr}${result.stdout}`)) return false
  throw new Error(`npm view ${name}@${version} failed:\n${result.stderr || result.stdout}`)
}

export function publishArgs(dir, { version, dryRun }) {
  // "./" keeps npm from reading "packages/sdk" as a GitHub shorthand.
  const args = ["publish", `./${dir}`, "--access", "public"]
  if (version.includes("-")) args.push("--tag", "next")
  // Provenance needs the GitHub OIDC token, which exists only in the real release job.
  args.push(dryRun ? "--dry-run" : "--provenance")
  return args
}

function summary(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`)
}

export function main(env = process.env) {
  const hasToken = Boolean(env.NODE_AUTH_TOKEN && env.NODE_AUTH_TOKEN.trim())
  const forced = env.RELEASE_DRY_RUN === "true"
  const dryRun = forced || !hasToken
  const head = []

  if (!hasToken && !forced) {
    const msg =
      "NPM_TOKEN is not set: DRY RUN, nothing is published to npm. Add the repository secret NPM_TOKEN (see RELEASE.md) and re-run this job."
    console.log(`::warning title=npm publish skipped::${msg}`)
    head.push(`> **${msg}**`, "")
  } else if (forced) {
    console.log("Dry run (pull request): nothing is published.")
    head.push("Dry run (pull request): nothing is published.", "")
  }
  if (!dryRun && env.REPO_PRIVATE === "true") {
    const msg =
      "The repository is private, and npm provenance works only for public repositories. Make seo-meow/seomeow-open public, then re-run this job (Re-run failed jobs). Nothing was published."
    console.log(`::error title=npm publish stopped::${msg}`)
    summary([`> **${msg}**`])
    return 1
  }

  const rows = ["| Package | Version | Result |", "|---|---|---|"]
  let failed = 0
  for (const dir of PACKAGES) {
    const { name, version } = JSON.parse(readFileSync(join(REPO_DIR, dir, "package.json"), "utf8"))
    let result
    try {
      if (isPublished(name, version)) {
        result = "already on npm, skipped"
      } else {
        const args = publishArgs(dir, { version, dryRun })
        console.log(`::group::npm ${args.join(" ")}`)
        const run = spawnSync("npm", args, { cwd: REPO_DIR, stdio: "inherit", env })
        console.log("::endgroup::")
        if (run.status !== 0) throw new Error(`npm publish exited with ${run.status}`)
        result = dryRun ? "dry run ok, not published" : "published"
      }
    } catch (error) {
      failed++
      result = `FAILED: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`
      console.log(`::error title=${name}@${version}::${error instanceof Error ? error.message : String(error)}`)
    }
    console.log(`${name}@${version}: ${result}`)
    rows.push(`| \`${name}\` | ${version} | ${result} |`)
  }
  summary(["## npm", "", ...head, ...rows])
  return failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
