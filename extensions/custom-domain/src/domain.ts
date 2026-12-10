/**
 * Domain names the owner types in, and the channel host a domain must point to.
 *
 * A custom domain is a plain host name: no scheme, path, port, user or IP address, at least two
 * labels, ASCII after IDNA (a Cyrillic domain becomes its xn-- form), and never seomeow.com or one
 * of its subdomains (those are the blogs' own addresses). Upper case and a trailing dot are folded.
 */
import { isIP } from "node:net"
import { domainToASCII } from "node:url"

import { channelSubdomain, SEOMEOW_DOMAIN } from "@seomeow/sdk"

export class DomainError extends Error {}

/** `blog.Example.com.` -> `blog.example.com`; throws `DomainError` with a reason a person can act on. */
export function normalizeDomain(input: unknown): string {
  if (typeof input !== "string" || input.trim() === "") throw new DomainError("domain: expected a host name like blog.example.com")
  const raw = input.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) throw new DomainError(`domain: no scheme, only the host (blog.example.com, not ${raw})`)
  if (/[/?#@\s]/.test(raw)) throw new DomainError("domain: only the host name, without a path, query, user or spaces")
  if (/:\d*$/.test(raw) || raw.includes("]")) throw new DomainError("domain: no port, only the host name")
  const unbracketed = raw.replace(/^\[|\]$/g, "")
  if (isIP(unbracketed)) throw new DomainError("domain: an IP address is not a domain; use a host name and a CNAME record")
  const ascii = domainToASCII(raw.toLowerCase().replace(/\.$/, ""))
  if (!ascii) throw new DomainError(`domain: not a valid host name: ${raw}`)
  if (ascii.length > 253) throw new DomainError("domain: longer than 253 characters")
  const labels = ascii.split(".")
  if (labels.length < 2) throw new DomainError("domain: needs at least two labels (example.com, blog.example.com)")
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) throw new DomainError(`domain: "${label}" is not a valid label (letters, digits and inner hyphens, at most 63)`)
  }
  if (/^\d+$/.test(labels[labels.length - 1]!)) throw new DomainError("domain: the last label cannot be all digits")
  if (ascii === SEOMEOW_DOMAIN || ascii.endsWith(`.${SEOMEOW_DOMAIN}`)) throw new DomainError(`domain: ${ascii} is a SeoMeow address already; the custom domain is your own (blog.example.com)`)
  if (ascii === "localhost" || ascii.endsWith(".localhost")) throw new DomainError("domain: localhost is not a public domain")
  return ascii
}

/** True for a name with exactly two labels (example.com): a zone apex in most cases, where a CNAME is impossible (RFC 1034, 3.6.2). */
export function looksLikeApex(domain: string): boolean {
  return domain.split(".").length === 2
}

/** The blog host a channel's custom domain points to: `Alexandr_Palchikov` -> `alexandr-palchikov.seomeow.com`. */
export function channelHost(channel: string): string {
  const input = channel.trim()
  const m = /^(?:https?:\/\/)?([a-z0-9-_]+)\.seomeow\.com\/?$/i.exec(input)
  return `${channelSubdomain(m ? m[1]! : input)}.${SEOMEOW_DOMAIN}`
}

/** `alexandr-palchikov.seomeow.com` -> `alexandr-palchikov`, the installation key. */
export function channelKey(host: string): string {
  return host.slice(0, -`.${SEOMEOW_DOMAIN}`.length)
}

/** A DNS name compared the way DNS compares: lower case, no trailing dot. */
export function sameName(a: string, b: string): boolean {
  return a.toLowerCase().replace(/\.$/, "") === b.toLowerCase().replace(/\.$/, "")
}
