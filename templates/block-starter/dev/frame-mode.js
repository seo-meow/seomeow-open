/**
 * Where the dev preview loads block frames from, and with which sandbox. Runs in the browser
 * (served as /__dev/frame-mode.js) and in Node (tests), so it imports nothing.
 *
 * StackBlitz (WebContainers) serves every port through a service worker. A frame whose sandbox
 * lacks allow-same-origin never reaches a service worker, so there the block frame showed a
 * StackBlitz error page instead of the block. In that one case, and only in the dev preview, the
 * frame element gets allow-same-origin so the navigation reaches the WebContainer. The block
 * document itself stays opaque: the block service sends `Content-Security-Policy: sandbox ...`
 * without allow-same-origin on every block document (src/lib/headers.js), and the page accepts
 * resize messages only from origin "null" (src/lib/frame-contract.js), so a frame that somehow
 * got a real origin can never resize. The blog never uses this: it is not part of the frame
 * contract, and the block frames there always get FRAME_SANDBOX.
 */

/** Hosts of WebContainer preview ports: <id>--<port>--<hash>.<...>.webcontainer(-api).io */
const WEBCONTAINER_SUFFIX = /\.(?:webcontainer|webcontainer-api)\.io$/i

/** True when the page runs as a StackBlitz / WebContainers port preview of the given port. */
export function isWebContainerHost(hostname, hostPort) {
  const host = String(hostname ?? "").toLowerCase()
  return WEBCONTAINER_SUFFIX.test(host) && host.includes(`--${Number(hostPort)}--`)
}

/** The block origin: another port (another origin) of the same dev server. */
export function blockOrigin({ protocol, hostname }, hostPort, blockPort) {
  // StackBlitz / WebContainers: every port has its own host name with --<port>-- in it.
  if (isWebContainerHost(hostname, hostPort)) return `${protocol}//${hostname.replace(`--${hostPort}--`, `--${blockPort}--`)}`
  // Locally the other loopback name makes the frame cross-site, not only cross-origin.
  const other = hostname === "localhost" ? "127.0.0.1" : hostname === "127.0.0.1" ? "localhost" : hostname
  return `${protocol}//${other.includes(":") ? `[${other}]` : other}:${blockPort}`
}

/**
 * Sandbox value the dev preview puts on a block frame.
 * - `base` must already be a safe frame sandbox (the page checks it with isSafeSandbox first);
 * - allow-same-origin is added only inside a WebContainer preview and only when the block origin
 *   differs from the page origin, so the frame can never share the page origin.
 */
export function devFrameSandbox({ base, pageLocation, hostPort, blockOrigin: frameOrigin }) {
  const tokens = String(base ?? "").trim().split(/\s+/).filter(Boolean)
  if (tokens.some((t) => t.toLowerCase() === "allow-same-origin")) throw new Error("base sandbox must not contain allow-same-origin")
  if (!isWebContainerHost(pageLocation?.hostname, hostPort)) return tokens.join(" ")
  const pageOrigin = `${pageLocation.protocol}//${pageLocation.host ?? pageLocation.hostname}`
  if (!frameOrigin || frameOrigin === pageOrigin) return tokens.join(" ")
  return [...tokens, "allow-same-origin"].join(" ")
}
