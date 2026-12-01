#!/usr/bin/env node
// One-time bootstrap of the four npm packages, run by the owner on their own machine.
//
// Why: an npm Trusted Publisher can be added only to a package that already exists, and the release
// workflow publishes only through trusted publishing. So each name is created once by hand with a
// placeholder version, then the Trusted Publisher is added on npmjs.com, then a v* tag releases the
// real version from CI (with provenance) within 2 days, which validates the configuration.
//
// The placeholder is 0.0.0-bootstrap.0 under the dist-tag "bootstrap": a package.json and a README,
// no code, no bin, no install scripts. It is not the first release on purpose: a release version
// published by hand would carry no provenance, and the CI run of the tag would skip it as "already
// on npm", so the Trusted Publisher would never get its validating first publish. A pre-release
// 0.0.0 sorts below every real version, and the first CI release moves "latest" to itself.
//
//   npm login                                                 (an account with 2FA turned on)
//   node scripts/release/bootstrap-first-publish.mjs          dry run: checks, prints the plan, publishes nothing
//   node scripts/release/bootstrap-first-publish.mjs --yes    publishes the placeholders (npm asks for the 2FA code)
//
// Safe to re-run: a name that already exists and is maintained by you is skipped; a name owned by
// someone else stops the run before anything is published.

import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { TRUSTED_PUBLISHER } from "./publish.mjs"
import { PACKAGES, REPO_DIR } from "./version.mjs"

export const BOOTSTRAP_VERSION = "0.0.0-bootstrap.0"
export const BOOTSTRAP_TAG = "bootstrap"

const USAGE = "Usage: node scripts/release/bootstrap-first-publish.mjs [--yes]\n  without --yes: dry run, nothing is published"

/** { yes } or throws on an unknown argument. */
export function parseArgs(argv) {
  const opts = { yes: false, help: false }
  for (const arg of argv) {
    if (arg === "--yes" || arg === "-y") opts.yes = true
    else if (arg === "--help" || arg === "-h") opts.help = true
    else throw new Error(`Unknown argument: ${arg}\n${USAGE}`)
  }
  return opts
}

function capture(args) {
  const result = spawnSync("npm", args, { cwd: REPO_DIR, encoding: "utf8" })
  if (result.error) throw result.error
  return result
}

function interactive(args) {
  // stdio inherit: npm asks for the 2FA code (or opens the browser) itself.
  const result = spawnSync("npm", args, { cwd: REPO_DIR, stdio: "inherit" })
  if (result.error) throw result.error
  return result.status ?? 1
}

const is404 = (r) => /E404|404 Not Found|is not in this registry/.test(`${r.stderr}${r.stdout}`)

/** Logged-in npm user, or null. */
export function whoami(run = capture) {
  const r = run(["whoami"])
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null
}

/** true = 2FA on, false = off, null = npm could not tell. */
export function twoFactor(run = capture) {
  const r = run(["profile", "get", "--json"])
  if (r.status !== 0) return null
  try {
    const tfa = JSON.parse(r.stdout).tfa
    if (!tfa || tfa === "disabled") return false
    if (typeof tfa === "object" && (tfa.pending || tfa.mode === "disabled")) return false
    return true
  } catch {
    return null
  }
}

/**
 * Whether a name can be bootstrapped: { state: "free" | "yours" | "taken" | "error", detail }.
 * "free" = npm view says 404. For an unscoped name npm can still refuse a name that is too similar
 * to an existing package; that only shows at publish time.
 */
export function checkName(name, user, run = capture) {
  const r = run(["view", name, "name", "maintainers", "--json"])
  if (r.status !== 0) {
    if (is404(r)) return { state: "free", detail: "not on npm" }
    return { state: "error", detail: `npm view ${name} failed: ${(r.stderr || r.stdout).trim().split("\n")[0]}` }
  }
  let maintainers = []
  try {
    const data = JSON.parse(r.stdout || "{}")
    maintainers = (Array.isArray(data) ? data[0]?.maintainers : data.maintainers) ?? []
  } catch {
    return { state: "error", detail: `npm view ${name}: unreadable answer` }
  }
  const names = maintainers.map((m) => (typeof m === "string" ? m.split(" ")[0] : m?.name)).filter(Boolean)
  if (user && names.includes(user)) return { state: "yours", detail: `exists, you maintain it (${names.join(", ")})` }
  return { state: "taken", detail: `exists, maintained by ${names.join(", ") || "someone else"}` }
}

/** package.json of the placeholder: identity and links of the real package, nothing executable. */
export function stubManifest(pkg) {
  return {
    name: pkg.name,
    version: BOOTSTRAP_VERSION,
    description: `Placeholder that reserves the name for SeoMeow. Not a release: install the latest version of ${pkg.name}.`,
    license: pkg.license,
    repository: pkg.repository,
    homepage: pkg.homepage,
    files: ["README.md"],
  }
}

function stubReadme(name) {
  return `# ${name}\n\nPlaceholder version ${BOOTSTRAP_VERSION}: it only reserves the package name so that npm trusted publishing can be configured.\nIt contains no code. Real releases are published from https://github.com/seo-meow/seomeow-open by GitHub Actions.\n`
}

export function stubPublishArgs(dir, { yes }) {
  const args = ["publish", dir, "--access", "public", "--tag", BOOTSTRAP_TAG]
  if (!yes) args.push("--dry-run")
  return args
}

export function settingsUrl(name) {
  return `https://www.npmjs.com/package/${name}/access`
}

/** The text the owner follows after the bootstrap (field values of the Trusted Publisher form). */
export function nextSteps(names) {
  const tp = TRUSTED_PUBLISHER
  return [
    "",
    "Next: add a Trusted Publisher to each package (Settings -> Trusted Publisher -> GitHub Actions):",
    ...names.map((n) => `  ${n}: ${settingsUrl(n)}`),
    "",
    "  Organization or user  " + tp.organization,
    "  Repository            " + tp.repository,
    "  Workflow filename     " + tp.workflow,
    "  Environment name      " + tp.environment,
    '  Allowed actions       tick "npm publish" (stage publish is always allowed)',
    "",
    "Then, within 2 days of adding the publishers, push a v* tag on main (RELEASE.md, section 2).",
    "A Trusted Publisher with no successful publish in 2 days expires and has to be recreated.",
  ]
}

function readPackages() {
  return PACKAGES.map((dir) => ({ dir, ...JSON.parse(readFileSync(join(REPO_DIR, dir, "package.json"), "utf8")) }))
}

function writeStub(root, pkg) {
  const dir = join(root, pkg.name.replace(/^@/, "").replace("/", "__"))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(stubManifest(pkg), null, 2)}\n`)
  writeFileSync(join(dir, "README.md"), stubReadme(pkg.name))
  return dir
}

/**
 * The whole run. Dependencies are injectable for tests:
 *   run(args)     -> { status, stdout, stderr }   (npm whoami / profile / view)
 *   publish(args) -> exit status                  (npm publish, interactive)
 * Returns the exit code.
 */
export function bootstrap({
  yes = false,
  packages = readPackages(),
  run = capture,
  publish = interactive,
  log = console.log,
  stubRoot = () => mkdtempSync(join(tmpdir(), "seomeow-bootstrap-")),
} = {}) {
  log(yes ? "Bootstrap: REAL publish of placeholder versions." : "Bootstrap: DRY RUN, nothing is published. Add --yes to publish.")

  const user = whoami(run)
  if (!user) {
    if (yes) {
      log("Not logged in to npm. Run `npm login` (an account with 2FA turned on), then run this again.")
      return 1
    }
    log("Warning: not logged in to npm (`npm login`). The dry run continues; --yes will refuse.")
  } else {
    log(`npm user: ${user}`)
    const tfa = twoFactor(run)
    if (tfa === false) {
      log("Two-factor authentication is off on this npm account. Turn it on (npmjs.com -> Account -> Two-Factor Authentication), then run this again.")
      if (yes) return 1
    } else if (tfa === null) {
      log("Warning: could not read the 2FA status (`npm profile get`). Make sure 2FA is on before publishing.")
    }
  }

  const checks = packages.map((pkg) => ({ pkg, ...checkName(pkg.name, user, run) }))
  for (const c of checks) log(`  ${c.pkg.name}: ${c.state} (${c.detail})`)
  const blocked = checks.filter((c) => c.state === "taken" || c.state === "error")
  if (blocked.length) {
    log("")
    log(`Stopped before publishing anything: ${blocked.map((c) => c.pkg.name).join(", ")} cannot be bootstrapped.`)
    log("A taken name means the packages have to be renamed: do not pick another name yourself, ask the maintainers.")
    return 1
  }

  const todo = checks.filter((c) => c.state === "free")
  let failed = 0
  if (todo.length) {
    const root = stubRoot()
    for (const { pkg } of todo) {
      const dir = writeStub(root, pkg)
      const args = stubPublishArgs(dir, { yes })
      log("")
      log(`npm ${args.join(" ")}`)
      const status = publish(args)
      if (status !== 0) {
        failed++
        log(`${pkg.name}: npm publish exited with ${status}.`)
      } else {
        log(`${pkg.name}@${BOOTSTRAP_VERSION}: ${yes ? `published (dist-tag ${BOOTSTRAP_TAG})` : "dry run ok, not published"}`)
      }
    }
  } else {
    log("Every name already exists and is yours: nothing to publish.")
  }

  if (failed) {
    log("")
    log(`${failed} package(s) failed. Fix the error above and run this again: published names are skipped.`)
    return 1
  }
  for (const line of nextSteps(packages.map((p) => p.name))) log(line)
  if (yes) log("\nnpm may also point \"latest\" at the placeholder until the first release moves it: check with `npm view <name> dist-tags`.")
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
  if (opts.help) {
    console.log(USAGE)
    process.exit(0)
  }
  process.exit(bootstrap({ yes: opts.yes }))
}
