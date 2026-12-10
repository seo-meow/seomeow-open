/**
 * Dev supervisor: runs dev/serve.js and restarts it when a file in src/, dev/ or fixtures/
 * changes. The open preview notices the restart and reloads the block frames (hot reload).
 * fs.watch where it works; polling where it does not (some containers and network drives).
 */
import { spawn } from "node:child_process"
import { existsSync, readdirSync, statSync, watch } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))

function snapshot(dirs) {
  const out = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name.startsWith(".")) continue
      const p = join(d, name)
      const s = statSync(p)
      if (s.isDirectory()) walk(p)
      else out.push(`${p}:${s.mtimeMs}:${s.size}`)
    }
  }
  dirs.filter(existsSync).forEach(walk)
  return out.join("|")
}

export function supervise({ projectDir, env = {}, log = console.log }) {
  const dirs = [join(projectDir, "src"), join(projectDir, "fixtures"), HERE]
  let child = null
  let timer = null
  let restarting = false

  const start = (quiet) => {
    child = spawn(process.execPath, [join(HERE, "serve.js")], {
      stdio: "inherit",
      env: { ...process.env, ...env, SEOMEOW_PROJECT_DIR: projectDir, SEOMEOW_DEV_QUIET: quiet ? "1" : "" },
    })
    child.on("exit", (code) => {
      if (!restarting && code && code !== 0) log("dev server stopped with an error; fix it and save, it restarts on the next change")
    })
  }

  const restart = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      restarting = true
      const old = child
      const next = () => {
        restarting = false
        start(true)
        log(`[${new Date().toLocaleTimeString()}] change saved: block service restarted, frames reload`)
      }
      if (old && old.exitCode === null) {
        old.once("exit", next)
        old.kill()
      } else next()
    }, 120)
  }

  let watchers = []
  try {
    watchers = dirs.filter(existsSync).map((d) => watch(d, { recursive: true }, (_e, file) => {
      if (file && /(?:^|[\\/])\./.test(String(file))) return
      restart()
    }))
  } catch {
    let last = snapshot(dirs)
    const poll = setInterval(() => {
      const now = snapshot(dirs)
      if (now !== last) {
        last = now
        restart()
      }
    }, 500)
    watchers = [{ close: () => clearInterval(poll) }]
  }

  start(false)
  const stop = () => {
    watchers.forEach((w) => w.close())
    child?.kill()
  }
  process.once("SIGINT", () => {
    stop()
    process.exit(0)
  })
  process.once("SIGTERM", () => {
    stop()
    process.exit(0)
  })
  return { stop }
}
