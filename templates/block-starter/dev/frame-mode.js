/**
 * Where the dev preview loads block frames from in the two-origin mode. Runs in the browser
 * (served as /__dev/frame-mode.js) and in Node (tests), so it imports nothing.
 *
 * StackBlitz (WebContainers) serves every port through a service worker, and a frame without
 * allow-same-origin never reaches a service worker. The dev preview does not work around that by
 * adding allow-same-origin: inside a WebContainer it runs in the single-origin mode instead
 * (src/lib/single-origin.js), where block documents go into sandboxed srcdoc frames. The frame
 * sandbox is the same in both modes and never has allow-same-origin.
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
